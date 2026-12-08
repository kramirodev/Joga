"""Migração de ``chargebacks``: aditiva, reversível e com constraints.

Requer ``JOGA_TEST_DATABASE_URL`` e usa schema isolado, como as demais
migrações financeiras. Sem o banco o teste é ignorado e fica para o CI.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import DBAPIError

from tests.migration_head import current_alembic_head

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "chargebacks_migration_test"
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


def _seed_purchase_payment(connection: Connection) -> uuid.UUID:
    user_id = uuid.uuid4()
    purchase_payment_id = uuid.uuid4()
    connection.execute(
        text("INSERT INTO users (id, tag, status) VALUES (:id, :tag, 'active')"),
        {"id": user_id, "tag": f"#C{user_id.hex[:3].upper()}"},
    )
    connection.execute(
        text(
            """
            INSERT INTO purchase_payments (
                id, user_id, kind, reference_id, amount_cents
            ) VALUES (:id, :user_id, 'ticket_pack', :reference_id, 3400)
            """
        ),
        {
            "id": purchase_payment_id,
            "user_id": user_id,
            "reference_id": uuid.uuid4(),
        },
    )
    connection.commit()
    return purchase_payment_id


def _insert_chargeback(
    connection: Connection,
    payment_id: uuid.UUID,
    *,
    provider_case_id: str = "CB-MIGRATION",
    status: str = "OPEN",
    amount_cents: int = 3400,
) -> None:
    connection.execute(
        text(
            """
            INSERT INTO chargebacks (
                id, payment_id, provider_case_id, status, amount_cents, opened_at
            ) VALUES (
                :id, :payment_id, :provider_case_id, :status, :amount_cents, now()
            )
            """
        ),
        {
            "id": uuid.uuid4(),
            "payment_id": payment_id,
            "provider_case_id": provider_case_id,
            "status": status,
            "amount_cents": amount_cents,
        },
    )


def test_chargebacks_migration_is_additive_and_reversible(
    alembic_env: tuple[Config, Connection],
) -> None:
    config, connection = alembic_env

    command.upgrade(config, PREVIOUS_REVISION)
    connection.commit()
    command.upgrade(config, "head")
    connection.commit()

    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
    assert _columns(connection, "chargebacks") == {
        "id",
        "payment_id",
        "provider_case_id",
        "status",
        "amount_cents",
        "reason",
        "opened_at",
        "closed_at",
        "raw",
        "created_at",
        "updated_at",
    }
    assert {
        "ck_chargebacks_status_valid",
        "ck_chargebacks_amount_non_negative",
        "fk_chargebacks_payment_id_purchase_payments",
        "pk_chargebacks",
        "uq_chargebacks_provider_case_id",
    }.issubset(_constraint_names(connection, "chargebacks"))
    assert {
        "ix_chargebacks_payment_opened",
        "ix_chargebacks_status_opened",
    }.issubset(_index_names(connection, "chargebacks"))

    payment_id = _seed_purchase_payment(connection)
    _insert_chargeback(connection, payment_id)
    connection.commit()

    invalid_rows: list[dict[str, Any]] = [
        {"status": "DECIDED"},
        {"amount_cents": -1},
    ]
    for overrides in invalid_rows:
        with pytest.raises(DBAPIError):
            _insert_chargeback(
                connection,
                payment_id,
                provider_case_id=f"CB-INVALID-{uuid.uuid4().hex[:6]}",
                **overrides,
            )
        connection.rollback()

    with pytest.raises(DBAPIError):
        _insert_chargeback(connection, payment_id)
    connection.rollback()

    with pytest.raises(DBAPIError):
        _insert_chargeback(connection, uuid.uuid4(), provider_case_id="CB-NO-PAYMENT")
    connection.rollback()

    for event_type in ("chargeback.opened", "chargeback.won", "chargeback.lost"):
        connection.execute(
            text("INSERT INTO finance_events (id, event_type) VALUES (:id, :event_type)"),
            {"id": uuid.uuid4(), "event_type": event_type},
        )
    connection.commit()
    with pytest.raises(DBAPIError):
        connection.execute(
            text("INSERT INTO finance_events (id, event_type) VALUES (:id, 'chargeback.invalid')"),
            {"id": uuid.uuid4()},
        )
    connection.rollback()

    connection.execute(
        text("DELETE FROM finance_events WHERE event_type IN ('chargeback.won', 'chargeback.lost')")
    )
    connection.commit()
    command.downgrade(config, PREVIOUS_REVISION)
    connection.commit()
    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION
    assert _columns(connection, "chargebacks") == set()

    connection.execute(
        text("INSERT INTO finance_events (id, event_type) VALUES (:id, 'chargeback.decided')"),
        {"id": uuid.uuid4()},
    )
    connection.commit()

    command.upgrade(config, "head")
    connection.commit()
    assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD_REVISION
