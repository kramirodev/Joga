"""Migração da indicação por código.

Requer ``JOGA_TEST_DATABASE_URL`` e usa schema isolado. Valida tabelas,
índices parciais, constraints, cascata de exclusão e reversibilidade.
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
SCHEMA = "referral_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "f6b7c8d9e0a1"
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


def _insert_user(connection: Connection, tag: str) -> uuid.UUID:
    user_id = uuid.uuid4()
    connection.execute(
        text("INSERT INTO users (id, tag, status) VALUES (:id, :tag, 'active')"),
        {"id": user_id, "tag": tag},
    )
    return user_id


def test_referral_migration_is_additive_reversible_and_enforces_constraints(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, PREVIOUS_REVISION)
    connection.commit()
    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert _columns(connection, "referral_codes") == {
        "id",
        "user_id",
        "code",
        "owner_installation_hash",
        "created_at",
        "expires_at",
        "revoked_at",
    }
    assert _columns(connection, "referral_invites") == {
        "id",
        "code_id",
        "referrer_user_id",
        "invitee_user_id",
        "invitee_installation_hash",
        "status",
        "reason_code",
        "season_id",
        "qualified_match_id",
        "created_at",
        "expires_at",
        "qualified_at",
    }
    assert "uq_referral_codes_active_user" in _index_names(connection, "referral_codes")
    assert "uq_referral_codes_code" in _constraint_names(connection, "referral_codes")
    assert "uq_lobby_keys_referral_source_ref" in _index_names(connection, "lobby_keys")
    assert "fk_referral_invites_invitee_user_id_users" in _constraint_names(
        connection, "referral_invites"
    )
    assert "uq_referral_invites_invitee_user_id" in _constraint_names(
        connection, "referral_invites"
    )
    assert "ck_referral_invites_status_valid" in _constraint_names(connection, "referral_invites")
    assert "ck_referral_invites_qualified_has_evidence" in _constraint_names(
        connection, "referral_invites"
    )

    referrer = _insert_user(connection, "#A001")
    invitee = _insert_user(connection, "#A002")
    code_id = uuid.uuid4()
    connection.execute(
        text(
            "INSERT INTO referral_codes (id, user_id, code, created_at, expires_at) "
            "VALUES (:id, :user_id, 'JG7K2M4P', now(), now() + interval '30 days')"
        ),
        {"id": code_id, "user_id": referrer},
    )
    connection.commit()

    with pytest.raises(DBAPIError):
        connection.execute(
            text(
                "INSERT INTO referral_codes (id, user_id, code, created_at, expires_at) "
                "VALUES (:id, :user_id, 'JG7K2M4Q', now(), now() + interval '30 days')"
            ),
            {"id": uuid.uuid4(), "user_id": referrer},
        )
    connection.rollback()

    invite_id = uuid.uuid4()
    connection.execute(
        text(
            "INSERT INTO referral_invites "
            "(id, code_id, referrer_user_id, invitee_user_id, status, created_at, expires_at) "
            "VALUES (:id, :code_id, :referrer, :invitee, 'PENDING', now(), "
            "now() + interval '90 days')"
        ),
        {
            "id": invite_id,
            "code_id": code_id,
            "referrer": referrer,
            "invitee": invitee,
        },
    )
    connection.commit()

    with pytest.raises(DBAPIError):
        connection.execute(
            text(
                "INSERT INTO referral_invites "
                "(id, code_id, referrer_user_id, invitee_user_id, status, created_at, expires_at) "
                "VALUES (:id, :code_id, :referrer, :invitee, 'PENDING', now(), "
                "now() + interval '90 days')"
            ),
            {
                "id": uuid.uuid4(),
                "code_id": code_id,
                "referrer": referrer,
                "invitee": invitee,
            },
        )
    connection.rollback()

    with pytest.raises(DBAPIError):
        connection.execute(
            text(
                "INSERT INTO referral_invites "
                "(id, code_id, referrer_user_id, invitee_user_id, status, created_at, expires_at) "
                "VALUES (:id, :code_id, :referrer, :referrer, 'PENDING', now(), "
                "now() + interval '90 days')"
            ),
            {"id": uuid.uuid4(), "code_id": code_id, "referrer": referrer},
        )
    connection.rollback()

    rejected_invitee = _insert_user(connection, "#A003")
    with pytest.raises(DBAPIError):
        connection.execute(
            text(
                "INSERT INTO referral_invites "
                "(id, code_id, referrer_user_id, invitee_user_id, status, created_at, expires_at) "
                "VALUES (:id, :code_id, :referrer, :invitee, 'REJECTED', now(), "
                "now() + interval '90 days')"
            ),
            {
                "id": uuid.uuid4(),
                "code_id": code_id,
                "referrer": referrer,
                "invitee": rejected_invitee,
            },
        )
    connection.rollback()

    qualified_invitee = _insert_user(connection, "#A004")
    with pytest.raises(DBAPIError):
        connection.execute(
            text(
                "INSERT INTO referral_invites "
                "(id, code_id, referrer_user_id, invitee_user_id, status, created_at, expires_at) "
                "VALUES (:id, :code_id, :referrer, :invitee, 'QUALIFIED', now(), "
                "now() + interval '90 days')"
            ),
            {
                "id": uuid.uuid4(),
                "code_id": code_id,
                "referrer": referrer,
                "invitee": qualified_invitee,
            },
        )
    connection.rollback()

    # Exclusão do convidado remove o convite em cascata.
    connection.execute(text("DELETE FROM users WHERE id = :id"), {"id": invitee})
    assert (
        connection.scalar(
            text("SELECT count(*) FROM referral_invites WHERE id = :id"), {"id": invite_id}
        )
        == 0
    )
    assert (
        connection.scalar(
            text("SELECT count(*) FROM referral_codes WHERE id = :id"), {"id": code_id}
        )
        == 1
    )

    # Chave de referral tem source_ref único por convite/lado; o passe não.
    connection.execute(
        text(
            "INSERT INTO lobby_keys (id, user_id, source, status, source_ref, expires_at) "
            "VALUES (:id, :user_id, 'referral', 'AVAILABLE', 'referral:x:referrer', "
            "now() + interval '30 days')"
        ),
        {"id": uuid.uuid4(), "user_id": referrer},
    )
    connection.commit()
    with pytest.raises(DBAPIError):
        connection.execute(
            text(
                "INSERT INTO lobby_keys (id, user_id, source, status, source_ref, expires_at) "
                "VALUES (:id, :user_id, 'referral', 'AVAILABLE', 'referral:x:referrer', "
                "now() + interval '30 days')"
            ),
            {"id": uuid.uuid4(), "user_id": referrer},
        )
    connection.rollback()
    connection.execute(
        text(
            "INSERT INTO lobby_keys (id, user_id, source, status, source_ref, expires_at) "
            "VALUES (:id, :user_id, 'pass', 'AVAILABLE', 'level:12', now() + interval '30 days')"
        ),
        {"id": uuid.uuid4(), "user_id": referrer},
    )
    connection.execute(
        text(
            "INSERT INTO lobby_keys (id, user_id, source, status, source_ref, expires_at) "
            "VALUES (:id, :user_id, 'pass', 'AVAILABLE', 'level:12', now() + interval '30 days')"
        ),
        {"id": uuid.uuid4(), "user_id": referrer},
    )
    connection.commit()

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert _columns(connection, "referral_codes") == set()
    assert _columns(connection, "referral_invites") == set()
    assert "uq_lobby_keys_referral_source_ref" not in _index_names(connection, "lobby_keys")

    command.upgrade(config, "head")
    connection.commit()
    assert "uq_referral_codes_active_user" in _index_names(connection, "referral_codes")
    command.check(config)
    connection.commit()
