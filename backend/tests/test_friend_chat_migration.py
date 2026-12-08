"""Migração do chat 1:1: aditiva, reversível e com constraints.

Requer ``JOGA_TEST_DATABASE_URL`` e usa schema isolado, como as demais
migrações. Sem o banco o teste é ignorado e fica para o CI.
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
from sqlalchemy.exc import DBAPIError

from tests.migration_head import current_alembic_head

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "friend_chat_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "a4d8e2f6b1c9"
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


def _columns(connection: Connection, table: str) -> set[str]:
    return {
        str(row.column_name)
        for row in connection.execute(
            text(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = :schema AND table_name = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def _index_names(connection: Connection, table: str) -> set[str]:
    return {
        str(row.indexname)
        for row in connection.execute(
            text(
                "SELECT indexname FROM pg_indexes WHERE schemaname = :schema AND tablename = :table"
            ),
            {"schema": SCHEMA, "table": table},
        )
    }


def _constraint_names(connection: Connection, table: str) -> set[str]:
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


def _rls_enabled(connection: Connection, table: str) -> bool:
    return bool(
        connection.scalar(
            text(
                "SELECT c.relrowsecurity FROM pg_class c "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = :schema AND c.relname = :table AND c.relkind = 'r'"
            ),
            {"schema": SCHEMA, "table": table},
        )
    )


def _seed_users(connection: Connection) -> tuple[uuid.UUID, uuid.UUID]:
    first = uuid.uuid4()
    second = uuid.uuid4()
    for user_id in (first, second):
        connection.execute(
            text("INSERT INTO users (id, tag, status) VALUES (:id, :tag, 'active')"),
            {"id": user_id, "tag": f"#{user_id.hex[:4].upper()}"},
        )
    connection.commit()
    return first, second


def _insert_chat(
    connection: Connection,
    low: uuid.UUID,
    high: uuid.UUID,
) -> uuid.UUID:
    chat_id = uuid.uuid4()
    connection.execute(
        text("INSERT INTO friend_chats (id, user_low_id, user_high_id) VALUES (:id, :low, :high)"),
        {"id": chat_id, "low": low, "high": high},
    )
    return chat_id


def _insert_message(
    connection: Connection, chat_id: uuid.UUID, sender_id: uuid.UUID, body: str
) -> None:
    connection.execute(
        text(
            "INSERT INTO friend_chat_messages (id, chat_id, sender_id, body) "
            "VALUES (:id, :chat_id, :sender_id, :body)"
        ),
        {
            "id": uuid.uuid4(),
            "chat_id": chat_id,
            "sender_id": sender_id,
            "body": body,
        },
    )


def test_friend_chat_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, PREVIOUS_REVISION)
    connection.commit()
    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert _columns(connection, "friend_chats") == {
        "id",
        "user_low_id",
        "user_high_id",
        "created_at",
        "updated_at",
        "last_read_low_at",
        "last_read_high_at",
    }
    assert _columns(connection, "friend_chat_messages") == {
        "id",
        "chat_id",
        "sender_id",
        "body",
        "created_at",
        "deleted_at",
    }
    assert {
        "pk_friend_chats",
        "uq_friend_chat_pair",
        "ck_friend_chats_distinct_users",
        "fk_friend_chats_user_low_id_users",
        "fk_friend_chats_user_high_id_users",
    }.issubset(_constraint_names(connection, "friend_chats"))
    assert {
        "pk_friend_chat_messages",
        "ck_friend_chat_messages_body_length_valid",
        "fk_friend_chat_messages_chat_id_friend_chats",
        "fk_friend_chat_messages_sender_id_users",
    }.issubset(_constraint_names(connection, "friend_chat_messages"))
    assert {
        "ix_friend_chat_low_updated",
        "ix_friend_chat_high_updated",
    }.issubset(_index_names(connection, "friend_chats"))
    assert "ix_friend_chat_message_chat_created" in _index_names(connection, "friend_chat_messages")
    assert _rls_enabled(connection, "friend_chats")
    assert _rls_enabled(connection, "friend_chat_messages")

    first, second = _seed_users(connection)
    low, high = sorted((first, second), key=str)
    chat_id = _insert_chat(connection, low, high)
    _insert_message(connection, chat_id, first, "olá")
    connection.commit()

    with pytest.raises(DBAPIError):
        _insert_chat(connection, low, high)
    connection.rollback()
    with pytest.raises(DBAPIError):
        _insert_chat(connection, first, first)
    connection.rollback()

    for invalid_body in ("", "x" * 2001):
        with pytest.raises(DBAPIError):
            _insert_message(connection, chat_id, first, invalid_body)
        connection.rollback()

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION
    assert _columns(connection, "friend_chats") == set()
    assert _columns(connection, "friend_chat_messages") == set()

    command.upgrade(config, "head")
    connection.commit()
    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
