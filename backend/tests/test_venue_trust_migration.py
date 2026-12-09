"""Migração do índice de confiabilidade da quadra: aditiva e reversível (ADR 0090).

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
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
SCHEMA = "venue_trust_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "c3d4e5f6a7b8"
VENUE_TRUST_REVISION = "d4e5f6a7b8c9"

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
                "WHERE table_schema = :schema AND table_name LIKE 'venue_trust_%'"
            ),
            {"schema": SCHEMA},
        )
    }


def _all_tables(connection: Connection) -> set[str]:
    """Todas as tabelas do schema isolado, para comparar o delta da migração."""

    return {
        str(row.table_name)
        for row in connection.execute(
            text("SELECT table_name FROM information_schema.tables WHERE table_schema = :schema"),
            {"schema": SCHEMA},
        )
    }


def _columns(connection: Connection, table: str) -> dict[str, str]:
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
    command.upgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert _tables(connection) == set()
    legacy_tables = _all_tables(connection)

    command.upgrade(config, VENUE_TRUST_REVISION)
    connection.commit()

    assert _tables(connection) == {"venue_trust_events", "venue_trust_accounts"}
    assert _all_tables(connection) - {"venue_trust_events", "venue_trust_accounts"} == legacy_tables

    event_columns = _columns(connection, "venue_trust_events")
    assert {"ref", "occurred_at", "event_type", "effective_delta", "details"} <= set(event_columns)
    account_columns = _columns(connection, "venue_trust_accounts")
    assert {"venue_space_id", "score", "qualifying_events", "status"} <= set(account_columns)

    assert "uq_venue_trust_events_ref" in _check_names(connection, "venue_trust_events")
    assert "ck_venue_trust_events_event_type_valid" in _check_names(
        connection, "venue_trust_events"
    )
    assert "ck_venue_trust_accounts_score_range_valid" in _check_names(
        connection, "venue_trust_accounts"
    )

    default_score = connection.scalar(
        text(
            "SELECT column_default FROM information_schema.columns "
            "WHERE table_schema = :schema AND table_name = 'venue_trust_accounts' "
            "AND column_name = 'score'"
        ),
        {"schema": SCHEMA},
    )
    assert default_score is not None and "70" in str(default_score)

    # Nenhuma tabela existente muda de significado; a migração não grava score.
    assert _all_tables(connection) == legacy_tables | {
        "venue_trust_events",
        "venue_trust_accounts",
    }
    assert connection.scalar(text("SELECT count(*) FROM venue_trust_accounts")) == 0

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert _tables(connection) == set()
    assert _all_tables(connection) == legacy_tables

    # A cadeia completa continua válida depois da reversão da migração isolada.
    command.upgrade(config, "head")
    connection.commit()
    command.check(config)
    connection.commit()
