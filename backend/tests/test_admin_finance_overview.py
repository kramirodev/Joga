"""Agregado financeiro da plataforma para o admin (Q-13 fatia 4)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking, BookingParticipant, BookingPayment
from app.modules.payments.models import (
    Chargeback,
    FinancialDispute,
    PaymentRefund,
    PurchasePayment,
    VenueRelease,
)
from tests.helpers_results import make_token, make_user
from tests.test_bookings_api import END, START, api_client, bearer, setup_booking

BASE = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)
DAY = timedelta(days=1)
OVERVIEW = "/api/v1/admin/finance/overview"


def _platform_admin(client: TestClient, db_session: Session) -> dict[str, str]:
    admin_id = make_user(db_session)
    db_session.commit()
    settings = Settings(_env_file=None, platform_admins=str(admin_id))
    client.app.dependency_overrides[get_settings] = lambda: settings

    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return bearer(make_token(db_session, admin_id))


def _booking(
    session: Session,
    context: dict,
    *,
    index: int,
    confirmed_at: datetime | None,
    total_cents: int = 48_000,
    venue_price_cents: int = 40_000,
    fee_cents: int = 8_000,
) -> Booking:
    booking = Booking(
        lobby_id=context["lobbies"][index].id,
        organization_id=context["organization"].id,
        organization_venue_id=context["venue"].id,
        venue_space_id=context["space"].id,
        created_by=context["users"][0],
        status="CONFIRMED" if confirmed_at is not None else "PAYMENT_PENDING",
        starts_at=START,
        ends_at=END,
        price_cents=venue_price_cents,
        venue_price_cents=venue_price_cents,
        fee_cents=fee_cents,
        fee_percent_applied=2_000,
        total_cents=total_cents,
        seats=2,
        policy_version="v1",
        cancellation_policy="standard",
        confirmed_at=confirmed_at,
    )
    session.add(booking)
    session.flush()
    return booking


def _payment(
    session: Session,
    booking: Booking,
    *,
    amount_cents: int,
    paid_at: datetime | None,
    status: str = "PAID",
) -> BookingPayment:
    participant = BookingParticipant(
        booking_id=booking.id,
        user_id=make_user(session),
        seat=1,
        contribution_cents=amount_cents,
        space_charge_cents=amount_cents,
        fee_charge_cents=0,
        payment_status=status,
    )
    session.add(participant)
    session.flush()
    payment = BookingPayment(
        booking_id=booking.id,
        participant_id=participant.id,
        version=1,
        amount_cents=amount_cents,
        status=status,
        paid_at=paid_at,
    )
    session.add(payment)
    session.flush()
    return payment


def _refund(
    session: Session,
    booking: Booking,
    payment: BookingPayment,
    *,
    amount_cents: int,
    status: str,
    processed_at: datetime | None,
) -> PaymentRefund:
    refund = PaymentRefund(
        booking_id=booking.id,
        booking_payment_id=payment.id,
        amount_cents=amount_cents,
        refund_type="FULL",
        idempotency_key=f"overview:{uuid.uuid4()}",
        status=status,
        processed_at=processed_at,
    )
    session.add(refund)
    session.flush()
    return refund


def _release(
    session: Session,
    context: dict,
    booking: Booking,
    *,
    amount_cents: int,
    status: str,
    released_at: datetime | None = None,
) -> VenueRelease:
    release = VenueRelease(
        organization_id=context["organization"].id,
        booking_id=booking.id,
        amount_cents=amount_cents,
        status=status,
        eligible_at=BASE,
        dispute_deadline=BASE + timedelta(days=3),
        released_at=released_at,
    )
    session.add(release)
    session.flush()
    return release


def _dispute(
    session: Session,
    context: dict,
    booking: Booking,
    *,
    amount_cents: int,
    status: str,
) -> FinancialDispute:
    dispute = FinancialDispute(
        organization_id=context["organization"].id,
        booking_id=booking.id,
        amount_cents=amount_cents,
        status=status,
        deadline_at=BASE + timedelta(days=3),
        reason="teste",
    )
    session.add(dispute)
    session.flush()
    return dispute


def _chargeback(
    session: Session,
    *,
    amount_cents: int,
    opened_at: datetime,
) -> Chargeback:
    payment = PurchasePayment(
        user_id=make_user(session),
        kind="ticket_pack",
        reference_id=uuid.uuid4(),
        amount_cents=amount_cents,
    )
    session.add(payment)
    session.flush()
    chargeback = Chargeback(
        payment_id=payment.id,
        provider_case_id=f"case:{uuid.uuid4()}",
        status="OPEN",
        amount_cents=amount_cents,
        opened_at=opened_at,
    )
    session.add(chargeback)
    session.flush()
    return chargeback


def _metrics(response_json: dict) -> dict[str, dict]:
    return {item["key"]: item for item in response_json["metrics"]}


def test_overview_sums_flow_metrics_and_period_boundaries(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    context = setup_booking(db_session, lobby_count=6)

    included = _booking(db_session, context, index=0, confirmed_at=BASE + timedelta(hours=1))
    _booking(db_session, context, index=1, confirmed_at=BASE + DAY)
    excluded_booking = _booking(db_session, context, index=2, confirmed_at=None)
    pending_release_booking = _booking(db_session, context, index=3, confirmed_at=None)
    open_dispute_booking = _booking(db_session, context, index=4, confirmed_at=None)
    closed_dispute_booking = _booking(db_session, context, index=5, confirmed_at=None)

    paid = _payment(db_session, included, amount_cents=12_000, paid_at=BASE + timedelta(minutes=30))
    later_payment = _payment(db_session, excluded_booking, amount_cents=5_000, paid_at=BASE + DAY)
    _payment(db_session, pending_release_booking, amount_cents=6_000, paid_at=BASE + DAY)

    _refund(
        db_session,
        included,
        paid,
        amount_cents=12_000,
        status="PROCESSED",
        processed_at=BASE + timedelta(hours=2),
    )
    _refund(
        db_session,
        excluded_booking,
        later_payment,
        amount_cents=5_000,
        status="PROCESSED",
        processed_at=BASE + DAY + timedelta(hours=1),
    )

    _release(
        db_session,
        context,
        excluded_booking,
        amount_cents=30_000,
        status="RELEASED",
        released_at=BASE + timedelta(hours=4),
    )
    _release(
        db_session,
        context,
        open_dispute_booking,
        amount_cents=99_000,
        status="RELEASED",
        released_at=BASE + DAY,
    )
    _release(
        db_session,
        context,
        pending_release_booking,
        amount_cents=20_000,
        status="PENDING",
    )

    _dispute(db_session, context, open_dispute_booking, amount_cents=5_000, status="OPEN")
    _dispute(db_session, context, closed_dispute_booking, amount_cents=9_000, status="ACCEPTED")

    _chargeback(db_session, amount_cents=7_000, opened_at=BASE + timedelta(hours=5))
    _chargeback(db_session, amount_cents=3_000, opened_at=BASE + DAY)
    db_session.commit()

    response = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": BASE.isoformat(), "to": (BASE + DAY).isoformat()},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["period"]["from"].startswith("2026-11-01T12:00:00")
    assert body["period"]["to"].startswith("2026-11-02T12:00:00")
    metrics = _metrics(body)

    assert set(metrics) == {
        "gmv_cents",
        "venue_price_cents",
        "joga_fee_cents",
        "bookings_count",
        "payments_count",
        "refunds_cents",
        "refunds_count",
        "releases_released_cents",
        "releases_pending_cents",
        "disputes_open_cents",
        "disputes_open_count",
        "chargebacks_cents",
        "chargebacks_count",
    }
    values = {key: item["value"] for key, item in metrics.items()}
    assert values == {
        "gmv_cents": 48_000,
        "venue_price_cents": 40_000,
        "joga_fee_cents": 8_000,
        "bookings_count": 1,
        "payments_count": 1,
        "refunds_cents": 12_000,
        "refunds_count": 1,
        "releases_released_cents": 30_000,
        "releases_pending_cents": 20_000,
        "disputes_open_cents": 5_000,
        "disputes_open_count": 1,
        "chargebacks_cents": 7_000,
        "chargebacks_count": 1,
    }
    for item in metrics.values():
        assert item["available"] is True
        assert item["reason"] is None
        assert item["source"]
        assert item["definition"]
        assert item["unit"] in {"cents", "count"}
    assert metrics["gmv_cents"]["unit"] == "cents"
    assert metrics["bookings_count"]["unit"] == "count"
    assert "confirmed_at" in metrics["gmv_cents"]["definition"]


def test_overview_empty_period_returns_zeros_and_all_sources_available(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)

    response = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": BASE.isoformat(), "to": (BASE + DAY).isoformat()},
    )
    assert response.status_code == 200, response.text
    metrics = _metrics(response.json())
    assert metrics
    for item in metrics.values():
        assert item["available"] is True
        assert item["reason"] is None
        assert item["value"] == 0


def test_overview_requires_platform_admin_and_valid_period(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session, lobby_count=1)
    params = {"from": BASE.isoformat(), "to": (BASE + DAY).isoformat()}

    unauthenticated = api.get(OVERVIEW, params=params)
    assert unauthenticated.status_code == 401

    # Dono da organização (fornecedor) não acessa o agregado da plataforma.
    owner = api.get(OVERVIEW, headers=bearer(context["tokens"][0]), params=params)
    assert owner.status_code == 403
    assert owner.json() == {"detail": {"code": "forbidden"}}

    headers = _platform_admin(client, db_session)
    assert api.get(OVERVIEW, headers=headers).status_code == 422
    assert (
        api.get(
            OVERVIEW,
            headers=headers,
            params={"from": BASE.isoformat()},
        ).status_code
        == 422
    )
    equal = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": BASE.isoformat(), "to": BASE.isoformat()},
    )
    assert equal.status_code == 422
    assert equal.json() == {"detail": {"code": "invalid_period"}}
    inverted = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": (BASE + DAY).isoformat(), "to": BASE.isoformat()},
    )
    assert inverted.status_code == 422
    assert inverted.json() == {"detail": {"code": "invalid_period"}}
    malformed = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": "ontem", "to": BASE.isoformat()},
    )
    assert malformed.status_code == 422


def test_overview_has_no_pii(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    context = setup_booking(db_session, lobby_count=1)
    booking = _booking(db_session, context, index=0, confirmed_at=BASE)
    _payment(db_session, booking, amount_cents=12_000, paid_at=BASE)
    db_session.commit()

    response = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": BASE.isoformat(), "to": (BASE + DAY).isoformat()},
    )
    assert response.status_code == 200, response.text
    payload = response.text.lower()
    for forbidden in ("user_id", "e-mail", "email", "cpf", "nome", "phone", "telefone", "@"):
        assert forbidden not in payload
    body = response.json()
    assert all(isinstance(item["value"], (int, type(None))) for item in body["metrics"])
    assert all(not isinstance(item["value"], str) for item in body["metrics"])


def test_overview_marks_missing_source_as_unavailable(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    context = setup_booking(db_session, lobby_count=1)
    _booking(db_session, context, index=0, confirmed_at=BASE)
    db_session.commit()

    db_session.execute(text("DROP TABLE chargebacks"))
    db_session.commit()

    response = api.get(
        OVERVIEW,
        headers=headers,
        params={"from": BASE.isoformat(), "to": (BASE + DAY).isoformat()},
    )
    assert response.status_code == 200, response.text
    metrics = _metrics(response.json())
    for key in ("chargebacks_cents", "chargebacks_count"):
        assert metrics[key]["available"] is False
        assert metrics[key]["value"] is None
        assert metrics[key]["reason"] == "fonte_indisponivel"
        assert metrics[key]["source"] == "chargebacks"
    # As demais fontes continuam disponíveis.
    assert metrics["gmv_cents"]["available"] is True
    assert metrics["gmv_cents"]["value"] == 48_000
