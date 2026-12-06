"""Migração do rateio em tickets do lobby fechado (Fase 2B2).

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
Valida que ``payment_deadline`` e ``closed_lobby_settlements`` são aditivos e
que o downgrade os remove, sem tocar nas colunas da fase 2B1.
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
SCHEMA = "closed_lobby_settlement_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "c0d1e2f3a4b5"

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


def _constraints(connection: Connection, table: str) -> set[str]:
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


def test_settlement_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    lobby_columns = _columns(connection, "closed_lobbies")
    assert "payment_deadline" in lobby_columns
    assert lobby_columns["payment_deadline"] is True

    settlement_columns = _columns(connection, "closed_lobby_settlements")
    assert set(settlement_columns) == {
        "id",
        "lobby_id",
        "user_id",
        "required_tickets",
        "paid_tickets",
        "status",
        "paid_at",
        "created_at",
        "updated_at",
    }
    constraints = _constraints(connection, "closed_lobby_settlements")
    assert "ck_closed_lobby_settlements_status_valid" in constraints
    assert "ck_closed_lobby_settlements_paid_within_required" in constraints
    assert "uq_closed_lobby_settlements_user" in constraints
    assert "fk_closed_lobby_settlements_lobby_id_closed_lobbies" in constraints
    assert "fk_closed_lobby_settlements_user_id_users" in constraints

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert "payment_deadline" not in _columns(connection, "closed_lobbies")
    assert _columns(connection, "closed_lobby_settlements") == {}

    command.upgrade(config, "head")
    connection.commit()
    assert "payment_deadline" in _columns(connection, "closed_lobbies")
    command.check(config)
    connection.commit()
