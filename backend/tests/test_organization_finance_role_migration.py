"""Migração do papel ``FINANCE``: aditiva no upgrade e segura no downgrade.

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
SCHEMA = "organization_finance_role_migration_test"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
PREVIOUS_REVISION = "b2c3d4e5f6a7"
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


def _seed_membership(
    connection: Connection,
    *,
    role: str,
) -> uuid.UUID:
    user_id = uuid.uuid4()
    organization_id = uuid.uuid4()
    membership_id = uuid.uuid4()
    connection.execute(
        text("INSERT INTO users (id, tag, status) VALUES (:id, :tag, 'active')"),
        {"id": user_id, "tag": f"#{user_id.hex[:4].upper()}"},
    )
    connection.execute(
        text("INSERT INTO organizations (id, name) VALUES (:id, :name)"),
        {"id": organization_id, "name": "Arena Financeira"},
    )
    connection.execute(
        text(
            """
            INSERT INTO organization_memberships (
                id, organization_id, user_id, role
            ) VALUES (:id, :organization_id, :user_id, :role)
            """
        ),
        {
            "id": membership_id,
            "organization_id": organization_id,
            "user_id": user_id,
            "role": role,
        },
    )
    connection.commit()
    return membership_id


def _insert_membership(
    connection: Connection,
    organization_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    role: str,
) -> None:
    connection.execute(
        text(
            """
            INSERT INTO organization_memberships (
                id, organization_id, user_id, role
            ) VALUES (:id, :organization_id, :user_id, :role)
            """
        ),
        {
            "id": uuid.uuid4(),
            "organization_id": organization_id,
            "user_id": user_id,
            "role": role,
        },
    )


def test_finance_role_migration_accepts_role_and_reverts_safely(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    # A constraint antiga pode ter nome autogerado pela convenção do SQLAlchemy;
    # o comportamento abaixo é a prova real de que ela foi substituída. Só o
    # nome canônico criado por esta migração é verificado explicitamente.
    assert "ck_organization_memberships_role_valid" in _constraint_names(
        connection, "organization_memberships"
    )

    finance_membership_id = _seed_membership(connection, role="FINANCE")
    assert (
        connection.scalar(
            text("SELECT role FROM organization_memberships WHERE id = :id"),
            {"id": finance_membership_id},
        )
        == "FINANCE"
    )

    user_id = uuid.uuid4()
    organization_id = uuid.uuid4()
    connection.execute(
        text("INSERT INTO users (id, tag, status) VALUES (:id, :tag, 'active')"),
        {"id": user_id, "tag": f"#{user_id.hex[:4].upper()}"},
    )
    connection.execute(
        text("INSERT INTO organizations (id, name) VALUES (:id, 'Outra Arena')"),
        {"id": organization_id},
    )
    connection.commit()
    with pytest.raises(DBAPIError):
        _insert_membership(connection, organization_id, user_id, role="GUEST")
    connection.rollback()

    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION
    # O downgrade remove o vínculo financeiro em vez de promovê-lo a OPERATOR.
    assert (
        connection.scalar(
            text("SELECT count(*) FROM organization_memberships WHERE id = :id"),
            {"id": finance_membership_id},
        )
        == 0
    )
    with pytest.raises(DBAPIError):
        _insert_membership(connection, organization_id, user_id, role="FINANCE")
    connection.rollback()

    command.upgrade(config, "head")
    connection.commit()
    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
