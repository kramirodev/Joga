"""Migração da enquete do lobby fechado (ADR 0056, Fase 2A).

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
Valida aditividade, o índice único parcial de uma enquete ativa por lobby e a
reversibilidade.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "closed_lobby_poll_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "c7d8e9f0a1b2"
NEW_TABLES = {
    "closed_lobby_polls",
    "closed_lobby_poll_options",
    "closed_lobby_poll_eligible",
    "closed_lobby_poll_votes",
}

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


def _tables(connection: Connection) -> set[str]:
    return {
        str(row.table_name)
        for row in connection.execute(
            text(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = :schema "
                "AND table_name LIKE 'closed_lobby_poll%'"
            ),
            {"schema": SCHEMA},
        )
    }


def _index_defs(connection: Connection, table: str) -> dict[str, str]:
    return {
        str(row.indexname): str(row.indexdef)
        for row in connection.execute(
            text(
                "SELECT indexname, indexdef FROM pg_indexes "
                "WHERE schemaname = :schema AND tablename = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def _check_names(connection: Connection, table: str) -> set[str]:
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


def test_upgrade_is_additive_and_downgrade_is_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    assert _tables(connection) == NEW_TABLES

    indexes = _index_defs(connection, "closed_lobby_polls")
    assert "uq_closed_lobby_polls_active" in indexes
    active_index = indexes["uq_closed_lobby_polls_active"]
    assert "UNIQUE INDEX" in active_index
    assert "WHERE" in active_index
    assert "'OPEN'::text" in active_index
    assert "ix_closed_lobby_polls_lobby_opened" in indexes

    checks = _check_names(connection, "closed_lobby_polls")
    assert "ck_closed_lobby_polls_status_valid" in checks
    assert "ck_closed_lobby_polls_execution_consistent" in checks
    assert "ck_closed_lobby_polls_window_order_valid" in checks
    option_checks = _check_names(connection, "closed_lobby_poll_options")
    assert "ck_closed_lobby_poll_options_public_or_ticketed" in option_checks
    vote_uniques = _check_names(connection, "closed_lobby_poll_votes")
    assert "uq_closed_lobby_poll_votes_user" in vote_uniques

    rls = {
        str(row.relname): bool(row.relrowsecurity)
        for row in connection.execute(
            text(
                "SELECT c.relname, c.relrowsecurity FROM pg_class c "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = :schema AND c.relname LIKE 'closed_lobby_poll%'"
            ),
            {"schema": SCHEMA},
        )
    }
    assert set(rls) == NEW_TABLES
    assert all(rls.values())

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert _tables(connection) == set()

    command.upgrade(config, "head")
    connection.commit()
    assert _tables(connection) == NEW_TABLES
    command.check(config)
    connection.commit()
