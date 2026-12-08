"""Migração dos holds de tickets (P0 do rateio 2B2).

Requer ``JOGA_TEST_DATABASE_URL`` e schema isolado. Valida criação aditiva,
índices/unicidade e reversibilidade.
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

from tests.migration_head import current_alembic_head

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "ticket_holds_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "e6f7a8b9c0d1"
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


def _columns(connection: Connection) -> dict[str, bool]:
    return {
        str(row.column_name): str(row.is_nullable) == "YES"
        for row in connection.execute(
            text(
                "SELECT column_name, is_nullable FROM information_schema.columns "
                "WHERE table_schema = :schema AND table_name = 'ticket_holds'"
            ),
            {"schema": SCHEMA},
        )
    }


def _indexes(connection: Connection) -> set[str]:
    return {
        str(row.indexname)
        for row in connection.execute(
            text(
                "SELECT indexname FROM pg_indexes "
                "WHERE schemaname = :schema AND tablename = 'ticket_holds'"
            ),
            {"schema": SCHEMA},
        )
    }


def _constraints(connection: Connection) -> set[str]:
    return {
        str(row.conname)
        for row in connection.execute(
            text(
                "SELECT c.conname FROM pg_constraint c "
                "JOIN pg_class t ON t.oid = c.conrelid "
                "JOIN pg_namespace n ON n.oid = t.relnamespace "
                "WHERE n.nspname = :schema AND t.relname = 'ticket_holds'"
            ),
            {"schema": SCHEMA},
        )
    }


def test_ticket_holds_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert set(_columns(connection)) == {
        "id",
        "user_id",
        "lot_id",
        "amount",
        "ref_type",
        "ref_id",
        "status",
        "created_at",
        "consumed_at",
        "released_at",
    }
    assert "ix_ticket_holds_user_ref" in _indexes(connection)
    assert "ix_ticket_holds_user_status" in _indexes(connection)
    constraints = _constraints(connection)
    assert "uq_ticket_holds_lot_ref" in constraints
    assert "ck_ticket_holds_status_valid" in constraints

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert _columns(connection) == {}

    command.upgrade(config, "head")
    connection.commit()
    assert set(_columns(connection)) == {
        "id",
        "user_id",
        "lot_id",
        "amount",
        "ref_type",
        "ref_id",
        "status",
        "created_at",
        "consumed_at",
        "released_at",
    }
    command.check(config)
    connection.commit()
