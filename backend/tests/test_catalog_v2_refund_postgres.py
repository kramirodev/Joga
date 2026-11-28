"""Concorrência do reembolso do catálogo v2 contra PostgreSQL real.

Usa schema isolado e roda apenas com ``JOGA_TEST_DATABASE_URL`` definido. Duas
transações tentam reembolsar o mesmo passe ao mesmo tempo: o lock da compra e a
unique de ``catalog_v2_refunds`` precisam resultar em uma linha e um estorno.
"""

from __future__ import annotations

import os
import threading
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.infrastructure.database.base import Base
from app.modules.catalog_v2.checkout import (
    SEASON_PASS_REF,
    activate_catalog_season_pass,
    create_season_pass,
    refund_season_pass,
)
from app.modules.catalog_v2.models import CatalogV2Refund
from app.modules.catalog_v2.seed import seed_catalog_v2
from app.modules.identity.models import User
from app.modules.payments.adapter import RefundResult, SimulatorPspAdapter
from app.modules.payments.models import PurchasePayment

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "catalog_v2_refund_test"

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="JOGA_TEST_DATABASE_URL não definido; teste de concorrência ignorado",
)


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    assert TEST_DATABASE_URL is not None
    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        connection.execute(text(f"CREATE SCHEMA {SCHEMA}"))
    admin_engine.dispose()

    database_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True).execution_options(
        schema_translate_map={None: SCHEMA}
    )
    Base.metadata.create_all(database_engine)
    yield database_engine

    Base.metadata.drop_all(database_engine)
    database_engine.dispose()

    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
    admin_engine.dispose()


@pytest.fixture
def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


@pytest.fixture(autouse=True)
def clean_tables(engine: Engine) -> Iterator[None]:
    yield
    with engine.begin() as connection:
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())


class CountingRefundAdapter(SimulatorPspAdapter):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.calls = 0

    def refund(
        self,
        *,
        provider_order_id: str,
        provider_payment_id: str | None,
        amount_cents: int,
    ) -> RefundResult:
        with self._lock:
            self.calls += 1
        return super().refund(
            provider_order_id=provider_order_id,
            provider_payment_id=provider_payment_id,
            amount_cents=amount_cents,
        )


def _seed_paid_pass(
    session_factory: sessionmaker[Session],
) -> tuple[uuid.UUID, uuid.UUID]:
    with session_factory() as session:
        seed_catalog_v2(session)
        user = User(status="active")
        session.add(user)
        session.flush()
        season_pass = create_season_pass(
            session,
            user.id,
            product_code="passe_temporada",
            payment_method="pix",
            installments=1,
        )
        session.add(
            PurchasePayment(
                user_id=user.id,
                kind=SEASON_PASS_REF,
                reference_id=season_pass.id,
                amount_cents=season_pass.amount_cents,
                provider="simulator",
                provider_order_id=f"SIM-{season_pass.id}",
                provider_payment_id=f"SIMPAY-{season_pass.id}",
                provider_status="approved",
                paid_at=datetime.now(UTC) - timedelta(days=32),
            )
        )
        season_pass.starts_at = datetime.now(UTC) - timedelta(days=32)
        activate_catalog_season_pass(session, season_pass.id)
        session.commit()
        return user.id, season_pass.id


def test_concurrent_refunds_create_one_row_and_one_psp_call(
    session_factory: sessionmaker[Session],
) -> None:
    user_id, pass_id = _seed_paid_pass(session_factory)
    adapter = CountingRefundAdapter()
    barrier = threading.Barrier(2)
    errors: list[BaseException] = []

    def worker() -> None:
        with session_factory() as session:
            try:
                barrier.wait(timeout=15)
                refund_season_pass(
                    session,
                    user_id,
                    pass_id,
                    adapter=adapter,
                    reason="duas requisições concorrentes",
                    consent_ip_hash="hash-de-teste",
                )
                session.commit()
            except BaseException as error:  # noqa: BLE001 - erro é inspecionado
                session.rollback()
                errors.append(error)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert not any(thread.is_alive() for thread in threads)
    assert errors == []

    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(CatalogV2Refund)) == 1
    assert adapter.calls == 1
