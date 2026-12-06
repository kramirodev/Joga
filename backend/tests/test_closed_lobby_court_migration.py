"""Migração da quadra do lobby fechado (ADR 0056, Fase 2B1).

Requer ``JOGA_TEST_DATABASE_URL`` (PostgreSQL descartável) e usa schema isolado.
Valida que o resultado da enquete, a quadra e o vínculo da reserva são
aditivos, que ``bookings.lobby_id`` passou a aceitar nulo e que o downgrade
reverte tudo.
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
SCHEMA = "closed_lobby_court_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "f0e1d2c3b4a5"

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


def test_upgrade_is_additive_and_downgrade_is_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    lobby_columns = _columns(connection, "closed_lobbies")
    for name in (
        "poll_id",
        "band_code",
        "court_chooser",
        "venue_id",
        "space_id",
        "booking_id",
        "court_selected_at",
    ):
        assert name in lobby_columns, name
        assert lobby_columns[name] is True

    lobbies = _constraints(connection, "closed_lobbies")
    assert "uq_closed_lobbies_poll" in lobbies
    assert "ck_closed_lobbies_court_chooser_valid" in lobbies
    assert "ck_closed_lobbies_court_pair_valid" in lobbies
    assert "ck_closed_lobbies_public_court_no_booking" in lobbies
    assert "fk_closed_lobbies_venue_id_organization_venues" in lobbies
    assert "fk_closed_lobbies_space_id_venue_spaces" in lobbies

    booking_columns = _columns(connection, "bookings")
    assert "closed_lobby_id" in booking_columns
    assert booking_columns["closed_lobby_id"] is True
    assert booking_columns["lobby_id"] is True
    bookings = _constraints(connection, "bookings")
    assert "uq_bookings_closed_lobby" in bookings
    assert "ck_bookings_single_lobby_source" in bookings
    assert "fk_bookings_closed_lobby_id_closed_lobbies" in bookings

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    lobby_columns = _columns(connection, "closed_lobbies")
    assert "poll_id" not in lobby_columns
    assert "booking_id" not in lobby_columns
    booking_columns = _columns(connection, "bookings")
    assert "closed_lobby_id" not in booking_columns
    assert booking_columns["lobby_id"] is False

    command.upgrade(config, "head")
    connection.commit()
    assert "closed_lobby_id" in _columns(connection, "bookings")
    command.check(config)
    connection.commit()
