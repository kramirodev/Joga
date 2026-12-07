"""Migração das Chaves de Lobby (ADR 0082).

Requer ``JOGA_TEST_DATABASE_URL`` e usa schema isolado. Valida tabelas,
índices, backfill dos níveis 12/20/28, trigger append-only e reversibilidade.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import DBAPIError

from tests.migration_head import current_alembic_head

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "lobby_keys_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "d5e6f7a8b9c0"
HEAD_REVISION = current_alembic_head()

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="JOGA_TEST_DATABASE_URL não definido; teste de migração ignorado",
)


@pytest.fixture
def alembic_env() -> Iterator[tuple[Config, Connection]]:
    assert TEST_DATABASE_URL is not None
    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        connection.execute(text(f"CREATE SCHEMA {SCHEMA}"))

    engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    connection = engine.connect()
    connection.execute(text(f"SET search_path TO {SCHEMA}, public, extensions"))
    connection.commit()

    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_ROOT / "migrations"))
    config.attributes["connection"] = connection
    config.attributes["version_table_schema"] = SCHEMA
    try:
        yield config, connection
    finally:
        connection.close()
        engine.dispose()
        with admin_engine.begin() as admin_connection:
            admin_connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        admin_engine.dispose()


def _columns(connection: Connection, table: str) -> dict[str, bool]:
    return {
        str(row.column_name): str(row.is_nullable) == "YES"
        for row in connection.execute(
            text(
                "SELECT column_name, is_nullable FROM information_schema.columns "
                "WHERE table_schema = :schema AND table_name = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def _index_names(connection: Connection, table: str) -> set[str]:
    return {
        str(row.indexname)
        for row in connection.execute(
            text(
                "SELECT indexname FROM pg_indexes WHERE schemaname = :schema AND tablename = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def _constraint_names(connection: Connection, table: str) -> set[str]:
    return {
        str(row.conname)
        for row in connection.execute(
            text(
                "SELECT c.conname FROM pg_constraint c "
                "JOIN pg_class t ON t.oid = c.conrelid "
                "JOIN pg_namespace n ON n.oid = t.relnamespace "
                "WHERE n.nspname = :schema AND t.relname = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def test_lobby_keys_migration_is_additive_reversible_and_append_only(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, PREVIOUS_REVISION)
    connection.commit()
    season_id = uuid.uuid4()
    connection.execute(
        text(
            "INSERT INTO seasons (id, code, starts_at, ends_at, status) "
            "VALUES (:id, '1999-Q1', now() - interval '1 day', "
            "now() + interval '30 days', 'active')"
        ),
        {"id": season_id},
    )
    for level in (12, 20, 28):
        connection.execute(
            text(
                "INSERT INTO season_track_levels "
                "(season_id, level, xp_required, free_tickets, track) "
                "VALUES (:season_id, :level, :xp, 0, 'free')"
            ),
            {"season_id": season_id, "level": level, "xp": level * 150},
        )
    connection.commit()

    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert set(_columns(connection, "lobby_keys")) == {
        "id",
        "user_id",
        "source",
        "status",
        "season_id",
        "source_ref",
        "held_lobby_id",
        "granted_at",
        "consumed_at",
        "expires_at",
    }
    assert set(_columns(connection, "lobby_key_events")) == {
        "id",
        "key_id",
        "kind",
        "lobby_id",
        "actor_user_id",
        "metadata",
        "created_at",
    }
    assert "ix_lobby_keys_user_status" in _index_names(connection, "lobby_keys")
    assert "ix_lobby_keys_user_expires" in _index_names(connection, "lobby_keys")
    assert "ix_lobby_key_events_key_created" in _index_names(connection, "lobby_key_events")
    assert "ck_lobby_key_events_kind_valid" in _constraint_names(connection, "lobby_key_events")
    backfilled = {
        int(row.level): int(row.lobby_keys)
        for row in connection.execute(
            text("SELECT level, lobby_keys FROM season_track_levels WHERE season_id = :season_id"),
            {"season_id": season_id},
        )
    }
    assert backfilled == {12: 1, 20: 1, 28: 1}

    trigger = connection.scalar(
        text(
            "SELECT tgname FROM pg_trigger tg "
            "JOIN pg_class c ON c.oid = tg.tgrelid "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = :schema AND c.relname = 'lobby_key_events' "
            "AND tgname = 'trg_lobby_key_events_append_only'"
        ),
        {"schema": SCHEMA},
    )
    assert trigger == "trg_lobby_key_events_append_only"

    user_id = uuid.uuid4()
    key_id = uuid.uuid4()
    event_id = uuid.uuid4()
    connection.execute(
        text("INSERT INTO users (id, tag, status) VALUES (:id, '#ABCD', 'active')"),
        {"id": user_id},
    )
    connection.execute(
        text(
            "INSERT INTO lobby_keys (id, user_id, source, expires_at) "
            "VALUES (:id, :user_id, 'admin', now() + interval '30 days')"
        ),
        {"id": key_id, "user_id": user_id},
    )
    connection.execute(
        text("INSERT INTO lobby_key_events (id, key_id, kind) VALUES (:id, :key_id, 'granted')"),
        {"id": event_id, "key_id": key_id},
    )
    connection.commit()

    with pytest.raises(DBAPIError):
        connection.execute(
            text("UPDATE lobby_key_events SET kind = 'held' WHERE id = :id"),
            {"id": event_id},
        )
    connection.rollback()
    with pytest.raises(DBAPIError):
        connection.execute(
            text("DELETE FROM lobby_key_events WHERE id = :id"),
            {"id": event_id},
        )
    connection.rollback()

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert _columns(connection, "lobby_keys") == {}
    assert _columns(connection, "lobby_key_events") == {}
    assert "lobby_keys" not in _columns(connection, "season_track_levels")

    command.upgrade(config, "head")
    connection.commit()
    assert "lobby_keys" in _columns(connection, "season_track_levels")
    command.check(config)
    connection.commit()
