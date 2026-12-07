"""Migração das tags de usuário e clã para 4 hex.

Requer ``JOGA_TEST_DATABASE_URL`` e schema isolado. Valida corte das tags
longas, resolução determinística de colisão, unicidade e reversibilidade.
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

from tests.migration_head import current_alembic_head

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "tags_4_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "f7a8b9c0d1e2"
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


def _tags(connection: Connection, table: str) -> dict[uuid.UUID, str]:
    return {
        uuid.UUID(str(row.id)): str(row.tag)
        for row in connection.execute(text(f"SELECT id, tag FROM {table}"))
    }


def test_tags_are_cut_to_four_and_collisions_resolved(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env
    command.upgrade(config, PREVIOUS_REVISION)
    connection.commit()

    first = uuid.uuid4()
    second = uuid.uuid4()
    clan_first = uuid.uuid4()
    clan_second = uuid.uuid4()
    connection.execute(
        text(
            "INSERT INTO users (id, tag, status, created_at) VALUES "
            "(:first, '#AAAAAAAA', 'active', '2026-01-01 00:00:00+00'), "
            "(:second, '#AAAAAAAA20', 'active', '2026-01-02 00:00:00+00')"
        ),
        {"first": first, "second": second},
    )
    connection.execute(
        text(
            "INSERT INTO clans (id, name, tag, created_at) VALUES "
            "(:first, 'Cla A', '#ABCD123', '2026-01-01 00:00:00+00'), "
            "(:second, 'Cla B', '#ABCD567', '2026-01-02 00:00:00+00')"
        ),
        {"first": clan_first, "second": clan_second},
    )
    connection.commit()

    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert _tags(connection, "users") == {first: "#AAAA", second: "#AAAB"}
    assert _tags(connection, "clans") == {clan_first: "#ABCD", clan_second: "#ABCE"}

    user_length = connection.scalar(
        text(
            "SELECT character_maximum_length FROM information_schema.columns "
            "WHERE table_schema = :schema AND table_name = 'users' AND column_name = 'tag'"
        ),
        {"schema": SCHEMA},
    )
    clan_length = connection.scalar(
        text(
            "SELECT character_maximum_length FROM information_schema.columns "
            "WHERE table_schema = :schema AND table_name = 'clans' AND column_name = 'tag'"
        ),
        {"schema": SCHEMA},
    )
    assert int(user_length) == 5
    assert int(clan_length) == 5
    command.check(config)
    connection.commit()

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert (
        int(
            connection.scalar(
                text(
                    "SELECT character_maximum_length FROM information_schema.columns "
                    "WHERE table_schema = :schema AND table_name = 'users' AND column_name = 'tag'"
                ),
                {"schema": SCHEMA},
            )
        )
        == 13
    )

    command.upgrade(config, "head")
    connection.commit()
    assert _tags(connection, "users") == {first: "#AAAA", second: "#AAAB"}
    command.check(config)
    connection.commit()
