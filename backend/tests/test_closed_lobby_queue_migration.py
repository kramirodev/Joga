"""Migração da entrada pela fila casual no lobby fechado (ADR 0081, fase 2B3).

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
Valida a coluna de modo de entrada, a tabela de pedidos, o vínculo da fila
casual ao lobby fechado, a RLS e a reversibilidade.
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
SCHEMA = "closed_lobby_queue_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "f3a4b5c6d7e8"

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


def _column_defaults(connection: Connection, table: str) -> dict[str, str | None]:
    return {
        str(row.column_name): row.column_default
        for row in connection.execute(
            text(
                "SELECT column_name, column_default FROM information_schema.columns "
                "WHERE table_schema = :schema AND table_name = :table"
            ),
            {"schema": SCHEMA, "table": table},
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


def _constraint_defs(connection: Connection, table: str) -> dict[str, str]:
    return {
        str(row.conname): str(row.definition)
        for row in connection.execute(
            text(
                "SELECT c.conname, pg_get_constraintdef(c.oid) AS definition "
                "FROM pg_constraint c "
                "JOIN pg_class t ON t.oid = c.conrelid "
                "JOIN pg_namespace n ON n.oid = t.relnamespace "
                "WHERE n.nspname = :schema AND t.relname = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def _rls(connection: Connection, table: str) -> tuple[bool, bool] | None:
    row = connection.execute(
        text(
            "SELECT c.relrowsecurity, c.relforcerowsecurity FROM pg_class c "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = :schema AND c.relname = :table"
        ),
        {"schema": SCHEMA, "table": table},
    ).one_or_none()
    if row is None:
        return None
    return bool(row.relrowsecurity), bool(row.relforcerowsecurity)


def test_queue_join_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    lobby_columns = _columns(connection, "closed_lobbies")
    assert "queue_join_mode" in lobby_columns
    assert lobby_columns["queue_join_mode"] is False
    lobby_defaults = _column_defaults(connection, "closed_lobbies")
    assert "'CLOSED'" in str(lobby_defaults["queue_join_mode"])

    lobby_constraints = _constraint_defs(connection, "closed_lobbies")
    assert "ck_closed_lobbies_queue_join_mode_valid" in lobby_constraints
    mode_check = lobby_constraints["ck_closed_lobbies_queue_join_mode_valid"]
    for mode in ("CLOSED", "AUTO", "APPROVAL"):
        assert f"'{mode}'" in mode_check

    lobby_indexes = _index_defs(connection, "closed_lobbies")
    assert "ix_closed_lobbies_queue_mode" in lobby_indexes
    queue_mode_index = lobby_indexes["ix_closed_lobbies_queue_mode"]
    for column in ("queue_join_mode", "status", "scheduled_start_at"):
        assert column in queue_mode_index

    request_columns = _columns(connection, "closed_lobby_join_requests")
    assert set(request_columns) == {
        "id",
        "lobby_id",
        "user_id",
        "status",
        "decided_by",
        "decided_at",
        "created_at",
        "updated_at",
    }
    assert request_columns["lobby_id"] is False
    assert request_columns["user_id"] is False
    assert request_columns["status"] is False
    assert request_columns["decided_by"] is True
    assert request_columns["decided_at"] is True
    request_defaults = _column_defaults(connection, "closed_lobby_join_requests")
    assert "'PENDING'" in str(request_defaults["status"])

    request_constraints = _constraint_defs(connection, "closed_lobby_join_requests")
    assert "ck_closed_lobby_join_requests_status_valid" in request_constraints
    status_check = request_constraints["ck_closed_lobby_join_requests_status_valid"]
    for status in ("PENDING", "APPROVED", "DECLINED", "CANCELLED"):
        assert f"'{status}'" in status_check
    assert "fk_closed_lobby_join_requests_lobby_id_closed_lobbies" in request_constraints
    assert (
        "ON DELETE CASCADE"
        in request_constraints["fk_closed_lobby_join_requests_lobby_id_closed_lobbies"]
    )
    assert "fk_closed_lobby_join_requests_user_id_users" in request_constraints
    assert "ON DELETE CASCADE" in request_constraints["fk_closed_lobby_join_requests_user_id_users"]
    assert "fk_closed_lobby_join_requests_decided_by_users" in request_constraints
    assert (
        "ON DELETE SET NULL"
        in request_constraints["fk_closed_lobby_join_requests_decided_by_users"]
    )

    request_indexes = _index_defs(connection, "closed_lobby_join_requests")
    assert "ix_closed_lobby_join_requests_lobby_status" in request_indexes
    assert "ix_closed_lobby_join_requests_user" in request_indexes
    assert "uq_closed_lobby_join_requests_pending" in request_indexes
    pending_index = request_indexes["uq_closed_lobby_join_requests_pending"]
    assert "UNIQUE INDEX" in pending_index
    assert "WHERE" in pending_index
    assert "'PENDING'::text" in pending_index

    assert _rls(connection, "closed_lobby_join_requests") == (True, False)

    queue_columns = _columns(connection, "queue_entries")
    assert "closed_lobby_id" in queue_columns
    assert queue_columns["closed_lobby_id"] is True
    queue_constraints = _constraint_defs(connection, "queue_entries")
    assert "fk_queue_entries_closed_lobby_id_closed_lobbies" in queue_constraints
    queue_fk = queue_constraints["fk_queue_entries_closed_lobby_id_closed_lobbies"]
    assert "REFERENCES closed_lobbies(id)" in queue_fk
    assert "ON DELETE SET NULL" in queue_fk
    queue_indexes = _index_defs(connection, "queue_entries")
    assert "ix_queue_entries_closed_lobby_id" in queue_indexes

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    lobby_columns = _columns(connection, "closed_lobbies")
    assert "queue_join_mode" not in lobby_columns
    assert "ck_closed_lobbies_queue_join_mode_valid" not in _constraint_defs(
        connection, "closed_lobbies"
    )
    assert "ix_closed_lobbies_queue_mode" not in _index_defs(connection, "closed_lobbies")
    assert _columns(connection, "closed_lobby_join_requests") == {}
    assert _rls(connection, "closed_lobby_join_requests") is None

    queue_columns = _columns(connection, "queue_entries")
    assert "closed_lobby_id" not in queue_columns
    assert "fk_queue_entries_closed_lobby_id_closed_lobbies" not in _constraint_defs(
        connection, "queue_entries"
    )
    assert "ix_queue_entries_closed_lobby_id" not in _index_defs(connection, "queue_entries")

    command.upgrade(config, "head")
    connection.commit()
    assert "queue_join_mode" in _columns(connection, "closed_lobbies")
    assert "closed_lobby_id" in _columns(connection, "queue_entries")
    command.check(config)
    connection.commit()
