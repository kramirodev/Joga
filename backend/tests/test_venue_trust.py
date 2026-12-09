"""Índice de confiabilidade comercial da quadra (ADR 0090).

Cobre o cálculo puro (escala, janela, meia-vida, idempotência por ``ref``,
teto de ganho e recuperação), os hooks nos fluxos de reserva e a leitura
restrita ao admin.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking
from app.modules.bookings.service import BookingService
from app.modules.identity.clock import utcnow
from app.modules.venue_trust.models import VenueTrustAccount, VenueTrustEvent
from app.modules.venue_trust.scoring import (
    AVAILABILITY_FAILURE,
    BOOKING_COMPLETED_CLEAN,
    CONTEST_UPHELD,
    EVENT_DELTAS,
    T2_SLA_BREACH,
    VENUE_CANCEL_AFTER_CONFIRMATION,
    VENUE_DECLINE,
    ScoringEvent,
    decay_weight,
    score_for_venue,
)
from app.modules.venue_trust.service import (
    VenueTrustEventNotFound,
    VenueTrustInvalid,
    VenueTrustService,
)
from tests.helpers_results import make_token, make_user
from tests.test_bookings_api import (
    END,
    START,
    api_client,
    bearer,
    confirm_all,
    create_booking,
    setup_booking,
)

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)


def event(
    event_type: str,
    *,
    days: float = 0,
    occurred_at: datetime | None = None,
    delta: float | None = None,
    ref: str | None = None,
    reversed_: bool = False,
    booking_id: UUID | None = None,
) -> ScoringEvent:
    """Evento de cálculo com ``ref`` única; o instante vem de ``days``."""

    return ScoringEvent(
        ref=ref or f"{event_type}:{uuid.uuid4()}",
        event_type=event_type,
        effective_delta=float(EVENT_DELTAS[event_type] if delta is None else delta),
        occurred_at=occurred_at or NOW - timedelta(days=days),
        reversed=reversed_,
        booking_id=booking_id,
    )


# -- cálculo puro -----------------------------------------------------------


def test_score_starts_at_seventy_and_each_weight_applies() -> None:
    assert score_for_venue([], NOW).score == 70.0
    cases = {
        VENUE_CANCEL_AFTER_CONFIRMATION: 62.0,
        VENUE_DECLINE: 66.0,
        AVAILABILITY_FAILURE: 64.0,
        T2_SLA_BREACH: 68.0,
        BOOKING_COMPLETED_CLEAN: 71.0,
        CONTEST_UPHELD: 72.0,
    }
    for event_type, expected in cases.items():
        assert score_for_venue([event(event_type)], NOW).score == expected


def test_score_respects_floor_and_ceiling() -> None:
    floor = score_for_venue([event(VENUE_CANCEL_AFTER_CONFIRMATION) for _ in range(10)], NOW)
    assert floor.score == 20.0

    ceiling = score_for_venue([event(CONTEST_UPHELD) for _ in range(20)], NOW)
    assert ceiling.score == 100.0


def test_window_boundary_and_half_life() -> None:
    # Exatamente 180 dias ainda conta, com peso 0,25.
    at_edge = event(VENUE_CANCEL_AFTER_CONFIRMATION, days=180)
    assert decay_weight(at_edge.occurred_at, NOW) == 0.25
    assert score_for_venue([at_edge], NOW).score == 68.0

    # Um segundo além da janela não conta.
    outside = event(
        VENUE_CANCEL_AFTER_CONFIRMATION,
        days=180,
        occurred_at=NOW - timedelta(days=180, seconds=1),
    )
    assert score_for_venue([outside], NOW).score == 70.0

    # Uma meia-vida reduz o peso pela metade.
    half_life = event(VENUE_CANCEL_AFTER_CONFIRMATION, days=90)
    assert score_for_venue([half_life], NOW).score == 66.0


def test_monthly_gain_cap_limits_clean_completions() -> None:
    same_month = [
        event(BOOKING_COMPLETED_CLEAN, occurred_at=NOW - timedelta(hours=index))
        for index in range(12)
    ]
    result = score_for_venue(same_month, NOW)
    assert result.qualifying_events == 10
    assert result.score > 79.0


def test_sample_status_follows_qualifying_events() -> None:
    two = [event(BOOKING_COMPLETED_CLEAN, days=index) for index in range(2)]
    assert score_for_venue(two, NOW).status == "insufficient_sample"
    three = [event(BOOKING_COMPLETED_CLEAN, days=index) for index in range(3)]
    assert score_for_venue(three, NOW).status == "active"


def test_reversed_event_does_not_count() -> None:
    cancelled = event(VENUE_CANCEL_AFTER_CONFIRMATION)
    assert score_for_venue([cancelled], NOW).score == 62.0
    reverted = event(
        VENUE_CANCEL_AFTER_CONFIRMATION,
        ref=cancelled.ref,
        reversed_=True,
    )
    assert score_for_venue([reverted], NOW).score == 70.0


def test_heavier_than_180_days_ignored_for_all_types() -> None:
    old_gain = event(BOOKING_COMPLETED_CLEAN, days=200)
    assert score_for_venue([old_gain], NOW).score == 70.0
    assert score_for_venue([old_gain], NOW).qualifying_events == 0


def test_same_booking_counts_only_the_severest_negative() -> None:
    booking_id = uuid.uuid4()
    blackout = event(AVAILABILITY_FAILURE, days=2, booking_id=booking_id)
    cancellation = event(VENUE_CANCEL_AFTER_CONFIRMATION, days=0, booking_id=booking_id)
    result = score_for_venue([blackout, cancellation], NOW)
    assert result.score == 62.0
    assert result.qualifying_events == 1


# -- persistência e idempotência -------------------------------------------


def _count_events(session: Session, venue_space_id: UUID) -> int:
    return int(
        session.scalar(
            select(func.count())
            .select_from(VenueTrustEvent)
            .where(VenueTrustEvent.venue_space_id == venue_space_id)
        )
        or 0
    )


def test_ref_is_idempotent_and_account_is_rebuildable(db_session: Session) -> None:
    context = setup_booking(db_session)
    service = VenueTrustService(db_session)
    booking_id = uuid.uuid4()
    kwargs = {
        "venue_space_id": context["space"].id,
        "organization_id": context["organization"].id,
        "event_type": VENUE_DECLINE,
        "booking_id": booking_id,
    }

    first = service.record_event(**kwargs)
    second = service.record_event(**kwargs)
    db_session.flush()

    assert first is not None
    assert second is None
    assert _count_events(db_session, context["space"].id) == 1
    assert first.ref == f"booking:{booking_id}:venue_decline"

    account = db_session.get(VenueTrustAccount, context["space"].id)
    assert account is not None
    assert account.score == 66.0
    assert account.qualifying_events == 1

    # A conta é cache: apagar e reconstruir reproduz o mesmo score.
    preserved = account.score
    db_session.delete(account)
    db_session.flush()
    rebuilt = service.rebuild(context["space"].id)
    assert rebuilt.score == preserved
    assert rebuilt.algorithm_version == "venue_trust_v1"


def test_unknown_event_type_and_ref_are_rejected(db_session: Session) -> None:
    context = setup_booking(db_session)
    service = VenueTrustService(db_session)
    try:
        service.record_event(
            venue_space_id=context["space"].id,
            organization_id=context["organization"].id,
            event_type="venue_review_star",
            ref="manual:unknown",
        )
    except VenueTrustInvalid:
        pass
    else:  # pragma: no cover - falha explícita do contrato
        raise AssertionError("tipo desconhecido foi aceito")


def test_reversal_is_a_new_event_and_recovers_symmetrically(db_session: Session) -> None:
    context = setup_booking(db_session)
    service = VenueTrustService(db_session)
    operator_id = make_user(db_session)
    original = service.record_event(
        venue_space_id=context["space"].id,
        organization_id=context["organization"].id,
        event_type=VENUE_CANCEL_AFTER_CONFIRMATION,
        booking_id=uuid.uuid4(),
    )
    assert original is not None
    db_session.flush()
    account = db_session.get(VenueTrustAccount, context["space"].id)
    assert account is not None and account.score == 62.0

    reversal = service.reverse_event(
        original.id, operator_id=operator_id, reason="suporte confirmou falha da rede"
    )
    db_session.flush()

    assert reversal is not None
    assert reversal.event_type == CONTEST_UPHELD
    assert reversal.reversal_of_event_id == original.id
    reverted = db_session.get(VenueTrustEvent, original.id)
    assert reverted is not None and reverted.reversed_at is not None
    # Reverte o −8 e aplica +2: 70 + 2.
    account = db_session.get(VenueTrustAccount, context["space"].id)
    assert account is not None and account.score == 72.0

    # Repetir a contestação não aplica o ajuste de novo.
    again = service.reverse_event(
        original.id, operator_id=operator_id, reason="reapresentação do suporte"
    )
    assert again is not None and again.id == reversal.id
    assert _count_events(db_session, context["space"].id) == 2


def test_reversal_of_unknown_event_raises(db_session: Session) -> None:
    service = VenueTrustService(db_session)
    try:
        service.reverse_event(
            uuid.uuid4(), operator_id=make_user(db_session), reason="evento inexistente"
        )
    except VenueTrustEventNotFound:
        pass
    else:  # pragma: no cover - falha explícita do contrato
        raise AssertionError("evento inexistente aceito")


# -- hooks dos fluxos de reserva -------------------------------------------


def _confirmed_booking(api: TestClient, context: dict) -> dict:
    booking = create_booking(api, context, context["lobbies"][0])
    confirm_all(api, context, booking["id"])
    accepted = api.post(
        f"/api/v1/organizations/{context['organization'].id}/bookings/{booking['id']}/accept",
        headers=bearer(context["tokens"][0]),
    )
    assert accepted.status_code == 200, accepted.text
    for token in context["tokens"]:
        paid = api.post(
            f"/api/v1/bookings/{booking['id']}/payments/simulate",
            headers=bearer(token),
        )
        assert paid.status_code == 200, paid.text
    body = api.get(
        f"/api/v1/bookings/{booking['id']}",
        headers=bearer(context["tokens"][0]),
    )
    assert body.status_code == 200
    assert body.json()["status"] == "CONFIRMED"
    return body.json()


def _space_events(db_session: Session, space_id: UUID) -> list[VenueTrustEvent]:
    return list(
        db_session.scalars(
            select(VenueTrustEvent).where(VenueTrustEvent.venue_space_id == space_id)
        ).all()
    )


def test_venue_cancel_after_confirmation_counts_once(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = _confirmed_booking(api, context)
    url = f"/api/v1/organizations/{context['organization'].id}/bookings/{booking['id']}/cancel"

    cancelled = api.post(url, headers=bearer(context["tokens"][0]), json={"reason": "chuva"})
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "CANCELLED_BY_VENUE"

    # Repetir a transição não cria segundo evento.
    repeated = api.post(url, headers=bearer(context["tokens"][0]), json={"reason": "chuva"})
    assert repeated.status_code == 200, repeated.text

    events = _space_events(db_session, context["space"].id)
    assert [(item.event_type, item.effective_delta) for item in events] == [
        (VENUE_CANCEL_AFTER_CONFIRMATION, -8.0)
    ]
    account = db_session.get(VenueTrustAccount, context["space"].id)
    assert account is not None and account.score == 62.0


def test_venue_decline_counts_and_is_idempotent(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    confirm_all(api, context, booking["id"])
    url = f"/api/v1/organizations/{context['organization'].id}/bookings/{booking['id']}/decline"

    first = api.post(url, headers=bearer(context["tokens"][0]), json={"reason": "sem equipe"})
    assert first.status_code == 200, first.text
    second = api.post(url, headers=bearer(context["tokens"][0]), json={"reason": "sem equipe"})
    assert second.status_code == 200, second.text

    events = _space_events(db_session, context["space"].id)
    assert [(item.event_type, item.effective_delta) for item in events] == [(VENUE_DECLINE, -4.0)]


def test_player_cancel_does_not_create_venue_event(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    confirm_all(api, context, booking["id"])

    cancelled = api.post(
        f"/api/v1/bookings/{booking['id']}/cancel",
        headers=bearer(context["tokens"][0]),
        json={"reason": "imprevisto"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "CANCELLED_BY_PLAYER"
    assert _space_events(db_session, context["space"].id) == []


def test_blackout_over_existing_booking_counts_once(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    confirm_all(api, context, booking["id"])
    base = (
        f"/api/v1/organizations/{context['organization'].id}"
        f"/venues/{context['venue'].id}/spaces/{context['space'].id}"
    )
    payload = {"starts_at": START.isoformat(), "ends_at": END.isoformat(), "reason": "manutenção"}

    created = api.post(f"{base}/blackouts", headers=bearer(context["tokens"][0]), json=payload)
    assert created.status_code == 201, created.text
    # O payload de bloqueio só aceita janelas diferentes; um segundo bloqueio
    # sobre a mesma reserva contaria uma vez por causa da ref.
    service = VenueTrustService(db_session)
    service.record_blackout_impact(context["space"].id, starts_at=START, ends_at=END)
    db_session.flush()

    events = _space_events(db_session, context["space"].id)
    assert [(item.event_type, item.effective_delta) for item in events] == [
        (AVAILABILITY_FAILURE, -6.0)
    ]
    assert events[0].booking_id == uuid.UUID(booking["id"])


def test_clean_completion_adds_one_when_no_incident(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = _confirmed_booking(api, context)

    completed = api.post(
        f"/api/v1/organizations/{context['organization'].id}/bookings/{booking['id']}/complete",
        headers=bearer(context["tokens"][0]),
    )
    assert completed.status_code == 200, completed.text
    events = _space_events(db_session, context["space"].id)
    assert [(item.event_type, item.effective_delta) for item in events] == [
        (BOOKING_COMPLETED_CLEAN, 1.0)
    ]
    account = db_session.get(VenueTrustAccount, context["space"].id)
    assert account is not None and account.score == 71.0


def test_late_t2_accept_counts_as_sla_breach(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    confirm_all(api, context, booking["id"])
    row = db_session.get(Booking, UUID(booking["id"]))
    assert row is not None and row.response_due_at is not None
    row.response_due_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.flush()

    accepted = api.post(
        f"/api/v1/organizations/{context['organization'].id}/bookings/{booking['id']}/accept",
        headers=bearer(context["tokens"][0]),
    )
    assert accepted.status_code == 200, accepted.text
    events = _space_events(db_session, context["space"].id)
    assert [(item.event_type, item.effective_delta) for item in events] == [(T2_SLA_BREACH, -2.0)]


def test_t2_expiry_without_response_counts_as_sla_breach(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    confirm_all(api, context, booking["id"])

    expired = BookingService(db_session).expire_due(now=utcnow() + timedelta(hours=3))
    assert expired >= 1

    row = db_session.get(Booking, UUID(booking["id"]))
    assert row is not None and row.status == "EXPIRED"
    events = _space_events(db_session, context["space"].id)
    assert [(item.event_type, item.effective_delta) for item in events] == [(T2_SLA_BREACH, -2.0)]


# -- leitura admin ----------------------------------------------------------


def admin_api(client: TestClient, db_session: Session, *, admin_id: UUID | None) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    settings = Settings(
        _env_file=None,
        platform_admins=str(admin_id) if admin_id is not None else "",
        ticket_purchase_enabled=True,
    )
    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: settings
    return client


def test_admin_trust_requires_platform_admin(client: TestClient, db_session: Session) -> None:
    context = setup_booking(db_session)
    admin_id = make_user(db_session)
    api = admin_api(client, db_session, admin_id=admin_id)
    url = f"/api/v1/admin/venues/{context['space'].id}/trust"

    missing = api.get(url)
    assert missing.status_code == 401

    player = api.get(url, headers=bearer(context["tokens"][0]))
    assert player.status_code == 403

    admin = api.get(url, headers=bearer(make_token(db_session, admin_id)))
    assert admin.status_code == 200, admin.text
    body = admin.json()
    assert body["venue_space_id"] == str(context["space"].id)
    assert body["score"] == 70.0
    assert body["status"] == "insufficient_sample"
    assert body["events"] == []
    assert body["total_events"] == 0


def test_admin_trust_lists_events_with_kind_and_timestamp(
    client: TestClient, db_session: Session
) -> None:
    context = setup_booking(db_session)
    admin_id = make_user(db_session)
    service = VenueTrustService(db_session)
    service.record_event(
        venue_space_id=context["space"].id,
        organization_id=context["organization"].id,
        event_type=VENUE_DECLINE,
        booking_id=uuid.uuid4(),
    )
    db_session.commit()
    api = admin_api(client, db_session, admin_id=admin_id)
    url = f"/api/v1/admin/venues/{context['space'].id}/trust"

    response = api.get(
        url,
        headers=bearer(make_token(db_session, admin_id)),
        params={"page": 1, "page_size": 1},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_events"] == 1
    assert body["score"] == 66.0
    assert body["status"] == "insufficient_sample"
    item = body["events"][0]
    assert item["event_type"] == VENUE_DECLINE
    assert item["label"] == "Recusa da quadra"
    assert item["occurred_at"] is not None
    assert item["effective_delta"] == -4.0

    missing = api.get(
        f"/api/v1/admin/venues/{uuid.uuid4()}/trust",
        headers=bearer(make_token(db_session, admin_id)),
    )
    assert missing.status_code == 404
    assert missing.json()["detail"]["code"] == "venue_space_not_found"
