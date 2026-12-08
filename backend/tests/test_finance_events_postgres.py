"""Eventos financeiros e leitura administrativa contra PostgreSQL real.

Cobre a camada append-only (especificação de dados financeiros §3), a emissão
nos fluxos de pagamento, ticket, passe, catálogo v2, repasse e claim, além dos
filtros/paginação/CSV admin. Usa schema isolado e roda só com
``JOGA_TEST_DATABASE_URL`` definido.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import os
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.infrastructure.database.base import Base
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking
from app.modules.catalog_v2.checkout import (
    SEASON_PASS_REF,
    activate_catalog_season_pass,
    activate_catalog_subscription,
    create_season_pass,
    create_subscription,
    refund_subscription,
    revoke_catalog_season_pass,
)
from app.modules.catalog_v2.seed import seed_catalog_v2
from app.modules.finance.events import (
    FinanceEventInvalid,
    record_event,
    sanitize_finance_metadata,
)
from app.modules.finance.models import FinanceEvent
from app.modules.identity.models import User
from app.modules.matchmaking.models import Lobby
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.passes.plans import seed_default_plans
from app.modules.passes.service import activate_subscription, cancel_subscription
from app.modules.passes.service import create_subscription as create_pass
from app.modules.payments.adapter import (
    ProviderStatus,
    SimulatorPspAdapter,
)
from app.modules.payments.financial import FinancialService
from app.modules.payments.models import PurchasePayment
from app.modules.payments.purchase import apply_status, open_charge
from app.modules.payments.service import PaymentService
from app.modules.profile.models import Sport, SportFormat
from app.modules.season.service import (
    claim_level,
    progress_for,
    seed_current_season,
    seed_season_track,
)
from app.modules.tickets.service import (
    confirm_purchase,
    consume,
    create_purchase,
    get_balance,
    seed_default_packs,
)
from app.modules.venues.models import VenueSpace
from tests.helpers_results import make_token, make_user

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "finance_events_test"

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="JOGA_TEST_DATABASE_URL não definido; teste de integração ignorado",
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


@pytest.fixture
def session(session_factory: sessionmaker[Session]) -> Iterator[Session]:
    with session_factory() as current:
        yield current


@pytest.fixture(autouse=True)
def clean_tables(engine: Engine) -> Iterator[None]:
    yield
    with engine.begin() as connection:
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())


class ApprovedAdapter(SimulatorPspAdapter):
    """PSP que devolve o pagamento como aprovado."""

    def __init__(self, payment: PurchasePayment) -> None:
        self.payment = payment

    def _status(self, provider_order_id: str) -> ProviderStatus:
        return ProviderStatus(
            provider="simulator",
            provider_order_id=provider_order_id,
            provider_payment_id=self.payment.provider_payment_id,
            status="approved",
            status_detail="accredited",
            amount_cents=self.payment.amount_cents,
            external_reference=f"{self.payment.kind}:{self.payment.reference_id}",
            raw={"test": True},
        )

    def get_order(self, provider_order_id: str) -> ProviderStatus:
        return self._status(provider_order_id)

    def get_payment(self, provider_payment_id: str) -> ProviderStatus:
        return self._status(self.payment.provider_order_id or provider_payment_id)


class FailedAdapter(SimulatorPspAdapter):
    def __init__(self, payment: PurchasePayment) -> None:
        self.payment = payment

    def get_order(self, provider_order_id: str) -> ProviderStatus:
        return ProviderStatus(
            provider="simulator",
            provider_order_id=provider_order_id,
            provider_payment_id=self.payment.provider_payment_id,
            status="failed",
            status_detail="insufficient_funds",
            amount_cents=self.payment.amount_cents,
            external_reference=f"{self.payment.kind}:{self.payment.reference_id}",
            raw={"test": True},
        )


def _events(session: Session, event_type: str | None = None) -> list[FinanceEvent]:
    statement = select(FinanceEvent).order_by(FinanceEvent.occurred_at.asc(), FinanceEvent.id.asc())
    if event_type is not None:
        statement = statement.where(FinanceEvent.event_type == event_type)
    return list(session.scalars(statement).all())


def _open_purchase_charge(
    session: Session, *, amount_cents: int = 3_400
) -> tuple[User, PurchasePayment]:
    seed_default_packs(session)
    user = User(status="active")
    session.add(user)
    session.flush()
    purchase = create_purchase(session, user.id, "pequeno")
    payment = open_charge(
        session,
        SimulatorPspAdapter(),
        kind="ticket_pack",
        reference_id=purchase.id,
        user_id=user.id,
        amount_cents=amount_cents,
        description="teste finance events",
    )
    session.commit()
    return user, payment


def test_payment_pix_created_approved_and_webhook_replay(session: Session) -> None:
    user, payment = _open_purchase_charge(session)

    created = _events(session, "payment.created")
    assert len(created) == 1
    assert created[0].ref_id == payment.id
    assert created[0].amount_cents == payment.amount_cents
    assert created[0].event_metadata["method"] == "pix"
    assert created[0].event_metadata["sku"] == "ticket_pack"

    service = PaymentService(session, ApprovedAdapter(payment))
    data_id = payment.provider_payment_id or ""
    for _ in range(2):
        service.handle_webhook(
            provider="simulator",
            event_id="evt-replay-1",
            event_type="payment",
            data_id=data_id,
            payload={"data": {"id": data_id}},
        )
    session.commit()

    approved = _events(session, "payment.approved")
    issued = _events(session, "ticket_lot.issued")
    assert len(approved) == 1
    assert approved[0].ref_id == payment.id
    assert approved[0].source == "webhook"
    assert len(issued) == 1
    assert issued[0].event_metadata["source"] == "purchase"
    assert get_balance(session, user.id) > 0


def test_payment_failed_is_recorded_once(session: Session) -> None:
    _user, payment = _open_purchase_charge(session)
    adapter = FailedAdapter(payment)
    status = adapter.get_order(payment.provider_order_id or "")
    apply_status(session, payment, status)
    apply_status(session, payment, status)
    session.commit()

    failed = _events(session, "payment.failed")
    assert len(failed) == 1
    assert failed[0].ref_id == payment.id
    assert failed[0].event_metadata["provider_status"] == "failed"
    assert failed[0].event_metadata["status_detail"] == "insufficient_funds"


def test_ticket_issued_and_consumed(session: Session) -> None:
    seed_default_packs(session)
    user = User(status="active")
    session.add(user)
    session.flush()
    purchase = create_purchase(session, user.id, "pequeno")
    confirm_purchase(session, user.id, purchase.id)
    session.commit()

    issued = _events(session, "ticket_lot.issued")
    assert len(issued) == 1
    assert issued[0].event_metadata["source"] == "purchase"
    assert issued[0].event_metadata["qty"] == purchase.tickets
    assert issued[0].event_metadata["unit_price_cents"] == 340

    booking_id = uuid.uuid4()
    consume(session, user.id, 2, ref_type="booking", ref_id=booking_id)
    consume(session, user.id, 2, ref_type="booking", ref_id=booking_id)
    session.commit()

    consumed = _events(session, "ticket.consumed")
    assert len(consumed) == 1
    assert consumed[0].ref_id == booking_id
    assert consumed[0].event_metadata["qty"] == 2


def test_pilot_pass_activation_and_cancellation(session: Session) -> None:
    seed_default_plans(session)
    user = User(status="active")
    session.add(user)
    session.flush()

    first = create_pass(session, user.id, "mensal_40")
    session.commit()
    cancel_subscription(session, user.id, first.id)
    session.commit()
    canceled = _events(session, "pass.canceled")
    assert len(canceled) == 1
    assert canceled[0].ref_id == first.id
    assert canceled[0].event_metadata["plan_code"] == first.plan_code

    subscription = create_pass(session, user.id, "mensal_40")
    session.commit()
    activate_subscription(session, subscription.id)
    session.commit()
    subscribed = _events(session, "pass.subscribed")
    assert len(subscribed) == 1
    assert subscribed[0].ref_id == subscription.id
    assert subscribed[0].event_metadata["plan_code"] == subscription.plan_code


def test_catalog_v2_subscription_activation_and_refund(session: Session) -> None:
    seed_catalog_v2(session)
    user = User(status="active")
    session.add(user)
    session.flush()
    subscription = create_subscription(
        session,
        user.id,
        plan_code="assinatura_mensal_20",
        payment_method="pix",
        installments=1,
    )
    session.add(
        PurchasePayment(
            user_id=user.id,
            kind="catalog_v2_subscription",
            reference_id=subscription.id,
            amount_cents=subscription.amount_cents,
            provider="simulator",
            provider_order_id=f"SIM-{subscription.id}",
            provider_payment_id=f"SIMPAY-{subscription.id}",
            provider_status="approved",
            paid_at=datetime.now(UTC),
        )
    )
    session.commit()

    activate_catalog_subscription(session, subscription.id)
    session.commit()
    subscribed = _events(session, "pass.subscribed")
    assert len(subscribed) == 1
    assert subscribed[0].ref_id == subscription.id
    assert subscribed[0].event_metadata["plan_code"] == "assinatura_mensal_20"

    refund = refund_subscription(
        session,
        user.id,
        subscription.id,
        adapter=SimulatorPspAdapter(),
        reason="arrependimento",
        now=datetime.now(UTC),
    )
    session.commit()
    assert refund.status == "processed"

    refunded = _events(session, "pass.refunded")
    payments = _events(session, "payment.refunded")
    assert len(refunded) == 1
    assert refunded[0].ref_id == subscription.id
    assert refunded[0].amount_cents == refund.net_cents
    assert len(payments) == 1
    assert payments[0].ref_id == subscription.id
    assert payments[0].amount_cents == refund.net_cents


def test_catalog_v2_season_pass_revoke_records_refund(session: Session) -> None:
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
            paid_at=datetime.now(UTC),
        )
    )
    session.commit()

    activate_catalog_season_pass(session, season_pass.id)
    revoke_catalog_season_pass(
        session,
        season_pass.id,
        amount_cents=season_pass.amount_cents,
        now=datetime.now(UTC),
    )
    session.commit()

    subscribed = _events(session, "pass.subscribed")
    refunded = _events(session, "pass.refunded")
    payments = _events(session, "payment.refunded")
    assert len(subscribed) == 1
    assert refunded[0].ref_type == SEASON_PASS_REF
    assert refunded[0].event_metadata["reason"] == "psp_refund"
    assert len(payments) == 1


def test_venue_release_event(session: Session) -> None:
    owner = User(status="active")
    organization = Organization(name="Arena Repasse")
    session.add_all([owner, organization])
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name="Arena Centro",
        timezone="UTC",
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(organization_venue_id=venue.id, name="Quadra 1")
    sport = Sport(slug="futebol", name="Futebol")
    session.add_all([space, sport])
    session.flush()
    format_ = SportFormat(
        sport_id=sport.id,
        slug="futebol-2x2",
        name="Futebol 2x2",
        team_size=2,
        total_participants=4,
        play_minutes=50,
        break_minutes=10,
        duration_minutes=60,
        version=1,
    )
    session.add(format_)
    session.flush()
    starts_at = datetime.now(UTC) - timedelta(days=10)
    ends_at = starts_at + timedelta(minutes=60)
    lobby = Lobby(
        format_id=format_.id,
        format_version=1,
        scheduled_start_at=starts_at,
        scheduled_end_at=ends_at,
        duration_minutes=60,
        center_lat=-23.5,
        center_lng=-46.6,
        radius_km=10,
        algorithm_version="test",
    )
    session.add(lobby)
    session.flush()
    booking = Booking(
        lobby_id=lobby.id,
        organization_id=organization.id,
        organization_venue_id=venue.id,
        venue_space_id=space.id,
        created_by=owner.id,
        status="CONFIRMED",
        starts_at=starts_at,
        ends_at=ends_at,
        price_cents=40_000,
        venue_price_cents=40_000,
        fee_cents=0,
        total_cents=40_000,
        seats=2,
        policy_version="v1",
        cancellation_policy="standard",
        confirmed_at=datetime.now(UTC),
    )
    session.add(booking)
    session.flush()
    financial = FinancialService(session)
    release = financial.ensure_release(booking.id)
    assert release is not None
    session.commit()

    assert financial.release_due(now=datetime.now(UTC)) == 1
    session.commit()

    released = _events(session, "venue.released")
    assert len(released) == 1
    assert released[0].ref_id == release.id
    assert released[0].amount_cents == 40_000
    assert released[0].source == "worker"
    assert released[0].event_metadata["booking_id"] == str(booking.id)


def test_claim_granted_event(session: Session) -> None:
    season = seed_current_season(session)
    seed_season_track(session, season)
    user = User(status="active")
    session.add(user)
    session.flush()
    progress = progress_for(session, user.id, season)
    progress.xp_total = 150 * 5
    progress.level = 5
    session.commit()

    claim, _item_code, free_tickets = claim_level(
        session,
        user_id=user.id,
        season=season,
        level=5,
        has_pass=True,
    )
    session.commit()

    granted = _events(session, "claim.granted")
    assert len(granted) == 1
    assert granted[0].ref_id == season.id
    assert granted[0].event_metadata["season"] == season.code
    assert granted[0].event_metadata["track"] == "free"
    assert granted[0].event_metadata["level"] == 5
    assert granted[0].event_metadata["free_tickets"] == free_tickets == 1
    assert claim.level == 5
    assert len(_events(session, "ticket_lot.issued")) == 1


def test_record_event_sanitizes_dedupe_and_rolls_back(
    session: Session, caplog: pytest.LogCaptureFixture
) -> None:
    metadata = {
        "email": "jogador@example.com",
        "cpf": "123.456.789-00",
        "phone": "+55 11 99999-9999",
        "name": "Fulano",
        "payer_email": "pagador@example.com",
        "customer_email": "cliente@example.com",
        "ip": "203.0.113.9",
        "nested": {"cpf": "123.456.789-00", "seat": 2},
        "sku": "ticket_pack",
    }
    with caplog.at_level(logging.INFO, logger="joga.finance.events"):
        first = record_event(
            session,
            "payment.created",
            metadata=metadata,
            dedupe_key="dedupe-1",
        )
        second = record_event(
            session,
            "payment.created",
            metadata=metadata,
            dedupe_key="dedupe-1",
        )
    session.commit()

    assert first.id == second.id
    stored = session.get(FinanceEvent, first.id)
    assert stored is not None
    assert stored.event_metadata == {
        "nested": {"seat": 2},
        "sku": "ticket_pack",
        "schema_version": 1,
    }
    assert sanitize_finance_metadata(metadata) == {
        "nested": {"seat": 2},
        "sku": "ticket_pack",
    }

    record = [item for item in caplog.records if item.message == "finance.event"][-1]
    logged = json.dumps(record.finance_event)  # type: ignore[attr-defined]
    assert "jogador@example.com" not in logged
    assert "123.456.789-00" not in logged
    assert "+55 11 99999-9999" not in logged
    assert "Fulano" not in logged

    count = session.scalar(
        select(func.count())
        .select_from(FinanceEvent)
        .where(
            FinanceEvent.event_type == "payment.created",
            FinanceEvent.dedupe_key == "dedupe-1",
        )
    )
    assert count == 1

    pending = record_event(
        session,
        "payment.failed",
        dedupe_key="rollback-1",
        metadata={"sku": "ticket_pack"},
    )
    pending_id = pending.id
    session.rollback()
    assert session.get(FinanceEvent, pending_id) is None

    with pytest.raises(FinanceEventInvalid):
        record_event(session, "payment.unknown", dedupe_key="bad-type")


def test_admin_finance_events_filters_pagination_and_csv(
    client: TestClient, session: Session
) -> None:
    admin_id = make_user(session)
    player_id = make_user(session)
    session.flush()
    first_at = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)
    second_at = first_at + timedelta(hours=2)
    ref_id = uuid.uuid4()
    record_event(
        session,
        "ticket_lot.issued",
        user_id=player_id,
        ref_type="ticket_lot",
        ref_id=ref_id,
        metadata={"source": "purchase", "qty": 2, "email": "x@example.com"},
        occurred_at=first_at,
        dedupe_key="admin-first",
    )
    record_event(
        session,
        "ticket.consumed",
        user_id=player_id,
        ref_type="booking",
        ref_id=ref_id,
        metadata={"qty": 1, "cpf": "123.456.789-00"},
        occurred_at=second_at,
        dedupe_key="admin-second",
    )
    session.commit()

    settings = Settings(
        _env_file=None,
        platform_admins=str(admin_id),
        ticket_purchase_enabled=True,
    )

    def override_session() -> Iterator[Session]:
        yield session

    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: settings

    admin_token = make_token(session, admin_id)
    player_token = make_token(session, player_id)
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    denied = client.get(
        "/api/v1/admin/finance/events",
        headers={"Authorization": f"Bearer {player_token}"},
    )
    assert denied.status_code == 403
    assert denied.json() == {"detail": {"code": "forbidden"}}

    response = client.get(
        "/api/v1/admin/finance/events",
        headers=admin_headers,
        params={
            "from": "2026-11-01T00:00:00Z",
            "to": "2026-11-01T23:59:59Z",
            "user_id": str(player_id),
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total"] == 2
    assert body["limit"] == 50
    assert body["offset"] == 0
    assert [item["event_type"] for item in body["items"]] == [
        "ticket.consumed",
        "ticket_lot.issued",
    ]

    filtered = client.get(
        "/api/v1/admin/finance/events",
        headers=admin_headers,
        params={
            "event_type": "ticket_lot.issued",
            "ref_type": "ticket_lot",
            "ref_id": str(ref_id),
        },
    )
    assert filtered.status_code == 200
    filtered_body = filtered.json()
    assert filtered_body["total"] == 1
    assert filtered_body["items"][0]["metadata"] == {
        "source": "purchase",
        "qty": 2,
        "schema_version": 1,
    }

    page = client.get(
        "/api/v1/admin/finance/events",
        headers=admin_headers,
        params={"limit": 1, "offset": 1},
    )
    assert page.status_code == 200
    page_body = page.json()
    assert page_body["total"] == 2
    assert len(page_body["items"]) == 1
    assert page_body["items"][0]["event_type"] == "ticket_lot.issued"

    exported = client.get(
        "/api/v1/admin/finance/events",
        headers=admin_headers,
        params={"format": "csv"},
    )
    assert exported.status_code == 200, exported.text
    assert exported.headers["content-type"].startswith("text/csv")
    rows = list(csv.reader(io.StringIO(exported.text)))
    assert rows[0] == [
        "id",
        "event_type",
        "occurred_at",
        "recorded_at",
        "user_id",
        "ref_type",
        "ref_id",
        "amount_cents",
        "currency",
        "metadata",
        "source",
        "dedupe_key",
        "created_at",
    ]
    assert len(rows) == 3
    assert "x@example.com" not in exported.text
    assert "123.456.789-00" not in exported.text
