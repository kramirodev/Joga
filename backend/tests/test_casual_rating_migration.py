"""Migração aditiva do MMR casual.

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
Valida a tabela, o índice de pareamento, as FKs e a reversibilidade.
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
SCHEMA = "casual_rating_migration_test"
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


def _table_exists(connection: Connection) -> bool:
    return bool(
        connection.scalar(
            text("SELECT to_regclass(:table) IS NOT NULL"),
            {"table": f"{SCHEMA}.casual_rating_accounts"},
        )
    )


def _columns(connection: Connection) -> dict[str, str]:
    return {
        str(row.column_name): str(row.data_type)
        for row in connection.execute(
            text(
                "SELECT column_name, data_type FROM information_schema.columns "
                "WHERE table_schema = :schema AND table_name = 'casual_rating_accounts'"
            ),
            {"schema": SCHEMA},
        )
    }


def _constraints(connection: Connection) -> dict[str, str]:
    return {
        str(row.conname): str(row.contype)
        for row in connection.execute(
            text(
                "SELECT c.conname, c.contype FROM pg_constraint c "
                "JOIN pg_class t ON t.oid = c.conrelid "
                "JOIN pg_namespace n ON n.oid = t.relnamespace "
                "WHERE n.nspname = :schema AND t.relname = 'casual_rating_accounts'"
            ),
            {"schema": SCHEMA},
        )
    }


def test_upgrade_adds_casual_table_and_downgrade_is_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    assert _table_exists(connection)
    columns = _columns(connection)
    assert set(columns) == {
        "user_id",
        "format_id",
        "rating",
        "matches_played",
        "last_match_id",
        "updated_at",
    }
    assert columns["rating"] == "double precision"
    assert columns["matches_played"] == "integer"

    constraints = _constraints(connection)
    assert constraints["pk_casual_rating_accounts"] == "p"
    indexes = {
        str(row.indexname)
        for row in connection.execute(
            text(
                "SELECT indexname FROM pg_indexes "
                "WHERE schemaname = :schema AND tablename = 'casual_rating_accounts'"
            ),
            {"schema": SCHEMA},
        )
    }
    assert "ix_casual_rating_account_format_rating" in indexes
    assert "ck_casual_rating_accounts_casual_matches_played_non_negative" in constraints

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert not _table_exists(connection)

    command.upgrade(config, "head")
    connection.commit()
    assert _table_exists(connection)
    command.check(config)
    connection.commit()

