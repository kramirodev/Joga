"""Migração: fechamento da fila + Outbox de analytics (schema isolado).

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável). Valida colunas,
constraint, índice parcial, tabela de Outbox, unicidade de ``event_id``, RLS e
reversibilidade até a revisão anterior.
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
SCHEMA = "analytics_outbox_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "f4a5b6c7d8e9"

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


def _column_types(connection: Connection, table: str) -> dict[str, str]:
    return {
        str(row.column_name): str(row.data_type)
        for row in connection.execute(
            text(
                "SELECT column_name, data_type FROM information_schema.columns "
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


def test_analytics_outbox_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    queue_columns = _columns(connection, "queue_entries")
    assert queue_columns["closed_at"] is True
    assert queue_columns["close_reason"] is True

    queue_constraints = _constraint_defs(connection, "queue_entries")
    reason_check = queue_constraints["ck_queue_entries_close_reason_valid"]
    for reason in ("user_leave", "replaced", "expired"):
        assert f"'{reason}'" in reason_check
    assert "closed_at IS NOT NULL" in reason_check
    assert "status" in reason_check

    queue_indexes = _index_defs(connection, "queue_entries")
    closed_index = queue_indexes["ix_queue_entries_closed_at"]
    assert "closed_at" in closed_index
    assert "WHERE" in closed_index

    outbox_columns = _columns(connection, "analytics_outbox")
    assert set(outbox_columns) == {
        "id",
        "event_id",
        "event_name",
        "user_id",
        "occurred_at",
        "properties",
        "created_at",
        "processed_at",
        "attempts",
        "last_error",
        "next_attempt_at",
    }
    assert outbox_columns["event_id"] is False
    assert outbox_columns["event_name"] is False
    assert outbox_columns["occurred_at"] is False
    assert outbox_columns["user_id"] is True
    assert outbox_columns["processed_at"] is True
    assert outbox_columns["attempts"] is False
    assert outbox_columns["last_error"] is True
    assert outbox_columns["next_attempt_at"] is True
    assert _column_types(connection, "analytics_outbox")["properties"] == "jsonb"

    outbox_constraints = _constraint_defs(connection, "analytics_outbox")
    assert "uq_analytics_outbox_event_id" in outbox_constraints
    assert "UNIQUE" in outbox_constraints["uq_analytics_outbox_event_id"]
    assert "ck_analytics_outbox_attempts_non_negative" in outbox_constraints
    user_fk = outbox_constraints["fk_analytics_outbox_user_id_users"]
    assert "REFERENCES users(id)" in user_fk
    assert "ON DELETE SET NULL" in user_fk

    outbox_indexes = _index_defs(connection, "analytics_outbox")
    pending = outbox_indexes["ix_analytics_outbox_pending"]
    for column in ("processed_at", "next_attempt_at", "occurred_at", "id"):
        assert column in pending

    assert _rls(connection, "analytics_outbox") == (True, False)

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert "closed_at" not in _columns(connection, "queue_entries")
    assert "close_reason" not in _columns(connection, "queue_entries")
    assert "ck_queue_entries_close_reason_valid" not in _constraint_defs(
        connection, "queue_entries"
    )
    assert "ix_queue_entries_closed_at" not in _index_defs(connection, "queue_entries")
    assert _columns(connection, "analytics_outbox") == {}
    assert _rls(connection, "analytics_outbox") is None

    command.upgrade(config, "head")
    connection.commit()
    assert "close_reason" in _columns(connection, "queue_entries")
    assert "event_id" in _columns(connection, "analytics_outbox")
    command.check(config)
    connection.commit()
