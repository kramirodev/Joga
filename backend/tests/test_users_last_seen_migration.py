"""Migração do último sinal de presença em ``users``.

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
Valida que ``last_seen_at`` e seu índice são aditivos e reversíveis.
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
SCHEMA = "users_last_seen_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "b3c4d5e6f7a8"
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


def _column(connection: Connection) -> tuple[str, str] | None:
    row = connection.execute(
        text(
            "SELECT is_nullable, data_type FROM information_schema.columns "
            "WHERE table_schema = :schema AND table_name = 'users' "
            "AND column_name = 'last_seen_at'"
        ),
        {"schema": SCHEMA},
    ).one_or_none()
    if row is None:
        return None
    return str(row.is_nullable), str(row.data_type)


def _index_names(connection: Connection) -> set[str]:
    return {
        str(row.indexname)
        for row in connection.execute(
            text(
                "SELECT indexname FROM pg_indexes "
                "WHERE schemaname = :schema AND tablename = 'users'"
            ),
            {"schema": SCHEMA},
        )
    }


def test_users_last_seen_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert _column(connection) == ("YES", "timestamp with time zone")
    assert "ix_users_last_seen_at" in _index_names(connection)

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert _column(connection) is None
    assert "ix_users_last_seen_at" not in _index_names(connection)

    command.upgrade(config, "head")
    connection.commit()
    assert _column(connection) == ("YES", "timestamp with time zone")
    command.check(config)
    connection.commit()
