"""Contrato das 6 famílias de insights: autorização, disponibilidade e números."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import (
    Booking,
    BookingEvent,
    BookingParticipant,
    BookingPayment,
)
from app.modules.identity.models import User
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.moderation.models import ModerationReport
from app.modules.notifications.models import Notification
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.outbox.models import OutboxEvent
from app.modules.payments.models import FinancialDispute, PaymentRefund
from app.modules.profile.models import SportFormat
from app.modules.results.models import MatchDispute
from app.modules.venues.models import VenueSpace
from tests.helpers_results import make_format, make_token

URL = "/api/v1/admin/insights/families"
FROM = datetime(2026, 11, 1, tzinfo=UTC)
TO = datetime(2026, 12, 1, tzinfo=UTC)
FAMILY_KEYS = [
    "liquidity",
    "reservations_finance",
    "users_retention",
    "quality",
    "notifications",
    "venues_b2b",
]


@dataclass(frozen=True)
class Seed:
    admin_id: uuid.UUID
    player_id: uuid.UUID
    org_a_id: uuid.UUID
    org_b_id: uuid.UUID
    pii_email: str


def api_client(client: TestClient, db_session: Session, *, admin_id: uuid.UUID) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    settings = Settings(_env_file=None, platform_admins=str(admin_id))
    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: settings
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def add_user(
    session: Session,
    created_at: datetime,
    *,
    email: str | None = None,
) -> User:
    user = User(status="active", created_at=created_at, email=email)
    session.add(user)
    session.flush()
    return user


def add_organization(session: Session, *, name: str, created_at: datetime) -> Organization:
    organization = Organization(name=name, status="active", created_at=created_at)
    session.add(organization)
    session.flush()
    return organization


def add_org_venue(
    session: Session,
    *,
    organization: Organization,
    name: str,
    created_at: datetime,
) -> OrganizationVenue:
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=name,
        city="São Paulo",
        state="SP",
        status="active",
        created_at=created_at,
    )
    session.add(venue)
    session.flush()
    return venue


def add_space(
    session: Session,
    *,
    org_venue: OrganizationVenue,
    name: str,
    created_at: datetime,
) -> VenueSpace:
    space = VenueSpace(
        organization_venue_id=org_venue.id,
        name=name,
        status="active",
        created_at=created_at,
    )
    session.add(space)
    session.flush()
    return space


def add_lobby(
    session: Session,
    *,
    sport_format: SportFormat,
    scheduled_start: datetime,
    created_at: datetime,
    status: str = "scheduled",
) -> Lobby:
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status=status,
        court_preference="ANY",
        scheduled_start_at=scheduled_start,
        scheduled_end_at=scheduled_start + timedelta(minutes=60),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        algorithm_version="level_v1",
        created_at=created_at,
    )
    session.add(lobby)
    session.flush()
    return lobby


def add_match(
    session: Session,
    *,
    lobby: Lobby,
    scheduled_start: datetime,
    participants: list[tuple[uuid.UUID, str]],
    finalized_at: datetime | None,
) -> Match:
    match = Match(
        lobby_id=lobby.id,
        state="FINALIZED" if finalized_at is not None else "IN_PROGRESS",
        scheduled_start_at=scheduled_start,
        scheduled_end_at=scheduled_start + timedelta(minutes=60),
        confirmation_deadline=scheduled_start - timedelta(hours=24),
        check_in_opens_at=scheduled_start - timedelta(hours=1),
        check_in_deadline=scheduled_start - timedelta(minutes=30),
        substitution_deadline=scheduled_start - timedelta(minutes=15),
        final_result="TEAM_1" if finalized_at is not None else None,
        finalized_at=finalized_at,
    )
    session.add(match)
    session.flush()
    for index, (user_id, status) in enumerate(participants):
        session.add(
            MatchParticipant(
                match_id=match.id,
                user_id=user_id,
                team=1 if index % 2 == 0 else 2,
                level="intermediate",
                status=status,
            )
        )
    session.flush()
    return match


def add_booking(
    session: Session,
    *,
    organization: Organization,
    org_venue: OrganizationVenue,
    space: VenueSpace,
    lobby: Lobby,
    status: str,
    starts_at: datetime,
    total_cents: int,
    fee_cents: int,
    created_at: datetime,
    confirmed_at: datetime | None,
    cancelled_at: datetime | None = None,
) -> Booking:
    booking = Booking(
        lobby_id=lobby.id,
        organization_id=organization.id,
        organization_venue_id=org_venue.id,
        venue_space_id=space.id,
        status=status,
        starts_at=starts_at,
        ends_at=starts_at + timedelta(minutes=60),
        price_cents=total_cents,
        venue_price_cents=total_cents - fee_cents,
        fee_cents=fee_cents,
        total_cents=total_cents,
        seats=4,
        policy_version="v1",
        cancellation_policy="standard",
        created_at=created_at,
        confirmed_at=confirmed_at,
        cancelled_at=cancelled_at,
    )
    session.add(booking)
    session.flush()
    return booking


def add_queue_entry(
    session: Session,
    *,
    user_id: uuid.UUID,
    sport_format: SportFormat,
    created_at: datetime,
    status: str,
    matched_at: datetime | None = None,
    closed_at: datetime | None = None,
    close_reason: str | None = None,
    lobby_id: uuid.UUID | None = None,
) -> QueueEntry:
    entry = QueueEntry(
        user_id=user_id,
        format_id=sport_format.id,
        mode="casual",
        court_preference="ANY",
        level="intermediate",
        status=status,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        lobby_id=lobby_id,
        created_at=created_at,
        matched_at=matched_at,
        closed_at=closed_at,
        close_reason=close_reason,
        expires_at=created_at + timedelta(days=1),
    )
    session.add(entry)
    session.flush()
    return entry


def add_notification(
    session: Session,
    *,
    user_id: uuid.UUID,
    kind: str,
    created_at: datetime,
    read_at: datetime | None,
    key: str,
) -> Notification:
    notification = Notification(
        user_id=user_id,
        kind=kind,
        title="Teste",
        body="Corpo",
        idempotency_key=key,
        created_at=created_at,
        read_at=read_at,
    )
    session.add(notification)
    session.flush()
    return notification


def add_outbox(
    session: Session,
    *,
    status: str,
    created_at: datetime,
    key: str,
) -> OutboxEvent:
    event = OutboxEvent(
        event_type="notification.created",
        aggregate_type="notification",
        aggregate_id=uuid.uuid4(),
        payload={"idempotency_key": key},
        status=status,
        created_at=created_at,
        available_at=created_at,
        dispatched_at=created_at if status == "DISPATCHED" else None,
    )
    session.add(event)
    session.flush()
    return event


def seed_dataset(session: Session) -> Seed:
    admin = add_user(session, datetime(2026, 10, 1, tzinfo=UTC))
    player = add_user(session, datetime(2026, 10, 1, tzinfo=UTC))
    previous = add_user(session, datetime(2026, 10, 5, tzinfo=UTC))
    pii_email = "leak@example.com"
    new_user = add_user(session, datetime(2026, 11, 5, tzinfo=UTC), email=pii_email)
    other_user = add_user(session, datetime(2026, 11, 6, tzinfo=UTC))

    org_a = add_organization(
        session, name="Arena Alfa", created_at=datetime(2026, 11, 2, tzinfo=UTC)
    )
    org_b = add_organization(
        session, name="Arena Beta", created_at=datetime(2026, 10, 15, tzinfo=UTC)
    )
    venue_a = add_org_venue(
        session,
        organization=org_a,
        name="Arena Alfa Centro",
        created_at=datetime(2026, 11, 3, tzinfo=UTC),
    )
    space_a = add_space(
        session,
        org_venue=venue_a,
        name="Quadra Alfa 1",
        created_at=datetime(2026, 11, 4, tzinfo=UTC),
    )
    venue_b = add_org_venue(
        session,
        organization=org_b,
        name="Arena Beta Centro",
        created_at=datetime(2026, 10, 10, tzinfo=UTC),
    )
    space_b = add_space(
        session,
        org_venue=venue_b,
        name="Quadra Beta 1",
        created_at=datetime(2026, 10, 11, tzinfo=UTC),
    )

    _, football = make_format(session, sport_slug="futebol", team_size=2)

    match_start = datetime(2026, 11, 10, 20, tzinfo=UTC)
    match_lobby = add_lobby(
        session,
        sport_format=football,
        scheduled_start=match_start,
        created_at=datetime(2026, 11, 5, 12, tzinfo=UTC),
        status="completed",
    )
    match = add_match(
        session,
        lobby=match_lobby,
        scheduled_start=match_start,
        participants=[(other_user.id, "checked_in"), (previous.id, "no_show")],
        finalized_at=match_start + timedelta(minutes=60),
    )

    booking1 = add_booking(
        session,
        organization=org_a,
        org_venue=venue_a,
        space=space_a,
        lobby=match_lobby,
        status="COMPLETED",
        starts_at=match_start,
        total_cents=10000,
        fee_cents=1000,
        created_at=datetime(2026, 11, 1, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 1, 10, tzinfo=UTC),
    )
    lobby2 = add_lobby(
        session,
        sport_format=football,
        scheduled_start=datetime(2026, 11, 25, 20, tzinfo=UTC),
        created_at=datetime(2026, 10, 28, tzinfo=UTC),
        status="cancelled",
    )
    booking2 = add_booking(
        session,
        organization=org_a,
        org_venue=venue_a,
        space=space_a,
        lobby=lobby2,
        status="CANCELLED_BY_PLAYER",
        starts_at=datetime(2026, 11, 25, 20, tzinfo=UTC),
        total_cents=3000,
        fee_cents=300,
        created_at=datetime(2026, 11, 3, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 3, tzinfo=UTC),
        cancelled_at=datetime(2026, 11, 4, tzinfo=UTC),
    )
    lobby3 = add_lobby(
        session,
        sport_format=football,
        scheduled_start=datetime(2026, 10, 20, 20, tzinfo=UTC),
        created_at=datetime(2026, 10, 1, tzinfo=UTC),
        status="completed",
    )
    add_booking(
        session,
        organization=org_a,
        org_venue=venue_a,
        space=space_a,
        lobby=lobby3,
        status="COMPLETED",
        starts_at=datetime(2026, 10, 20, 20, tzinfo=UTC),
        total_cents=7000,
        fee_cents=700,
        created_at=datetime(2026, 10, 15, tzinfo=UTC),
        confirmed_at=datetime(2026, 10, 15, tzinfo=UTC),
    )
    lobby4 = add_lobby(
        session,
        sport_format=football,
        scheduled_start=datetime(2026, 11, 22, 20, tzinfo=UTC),
        created_at=datetime(2026, 10, 28, tzinfo=UTC),
    )
    add_booking(
        session,
        organization=org_b,
        org_venue=venue_b,
        space=space_b,
        lobby=lobby4,
        status="CONFIRMED",
        starts_at=datetime(2026, 11, 22, 20, tzinfo=UTC),
        total_cents=5000,
        fee_cents=500,
        created_at=datetime(2026, 11, 2, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 2, 10, tzinfo=UTC),
    )

    participant = BookingParticipant(
        booking_id=booking1.id,
        user_id=new_user.id,
        seat=1,
        contribution_cents=10000,
        space_charge_cents=9000,
        fee_charge_cents=1000,
        funding_source="pix",
        payment_status="PAID",
        confirmed_at=datetime(2026, 11, 1, 10, tzinfo=UTC),
    )
    session.add(participant)
    session.flush()
    payment = BookingPayment(
        booking_id=booking1.id,
        participant_id=participant.id,
        version=1,
        amount_cents=1000,
        status="PAID",
        paid_at=datetime(2026, 11, 1, 10, tzinfo=UTC),
        created_at=datetime(2026, 11, 1, 10, tzinfo=UTC),
    )
    session.add(payment)
    session.flush()
    session.add(
        PaymentRefund(
            booking_id=booking1.id,
            booking_payment_id=payment.id,
            amount_cents=1000,
            refund_type="FULL",
            status="PROCESSED",
            idempotency_key="test-family-refund",
            created_at=datetime(2026, 11, 13, tzinfo=UTC),
            processed_at=datetime(2026, 11, 13, 12, tzinfo=UTC),
        )
    )
    session.add(
        FinancialDispute(
            organization_id=org_a.id,
            booking_id=booking1.id,
            amount_cents=500,
            status="OPEN",
            deadline_at=datetime(2026, 11, 20, tzinfo=UTC),
            reason="teste",
            created_at=datetime(2026, 11, 14, tzinfo=UTC),
        )
    )

    add_queue_entry(
        session,
        user_id=new_user.id,
        sport_format=football,
        created_at=datetime(2026, 11, 10, 9, tzinfo=UTC),
        status="matched",
        matched_at=datetime(2026, 11, 10, 9, 1, tzinfo=UTC),
        lobby_id=match_lobby.id,
    )
    add_queue_entry(
        session,
        user_id=other_user.id,
        sport_format=football,
        created_at=datetime(2026, 11, 10, 9, tzinfo=UTC),
        status="matched",
        matched_at=datetime(2026, 11, 10, 9, 3, tzinfo=UTC),
    )
    add_queue_entry(
        session,
        user_id=previous.id,
        sport_format=football,
        created_at=datetime(2026, 11, 11, 9, tzinfo=UTC),
        status="expired",
        closed_at=datetime(2026, 11, 11, 9, 30, tzinfo=UTC),
        close_reason="expired",
    )
    add_queue_entry(
        session,
        user_id=previous.id,
        sport_format=football,
        created_at=datetime(2026, 10, 1, 9, tzinfo=UTC),
        status="matched",
        matched_at=datetime(2026, 10, 1, 9, 1, tzinfo=UTC),
    )

    session.add(
        MatchDispute(
            match_id=match.id,
            reason="QUORUM",
            status="OPEN",
            opened_at=datetime(2026, 11, 10, 22, tzinfo=UTC),
        )
    )
    session.add(
        ModerationReport(
            reporter_id=other_user.id,
            target_user_id=previous.id,
            lobby_id=match_lobby.id,
            category="OTHER",
            description="Teste de contrato",
            context=[],
            status="OPEN",
            priority=50,
            severity="LOW",
            classifier_version="v1",
            created_at=datetime(2026, 11, 11, tzinfo=UTC),
        )
    )
    session.add(
        BookingEvent(
            booking_id=booking2.id,
            event_type="booking.cancelled",
            from_status="CANCELLED_BY_PLAYER",
            to_status="CANCELLED_BY_PLAYER",
            created_at=datetime(2026, 11, 4, tzinfo=UTC),
        )
    )

    add_notification(
        session,
        user_id=new_user.id,
        kind="booking_confirmed",
        created_at=datetime(2026, 11, 5, 9, tzinfo=UTC),
        read_at=datetime(2026, 11, 5, 10, tzinfo=UTC),
        key="family-notification-1",
    )
    add_notification(
        session,
        user_id=new_user.id,
        kind="booking_confirmed",
        created_at=datetime(2026, 11, 6, 9, tzinfo=UTC),
        read_at=None,
        key="family-notification-2",
    )
    add_notification(
        session,
        user_id=other_user.id,
        kind="match_reminder",
        created_at=datetime(2026, 11, 7, 9, tzinfo=UTC),
        read_at=datetime(2026, 11, 8, 9, tzinfo=UTC),
        key="family-notification-3",
    )
    add_notification(
        session,
        user_id=previous.id,
        kind="match_reminder",
        created_at=datetime(2026, 10, 20, 9, tzinfo=UTC),
        read_at=None,
        key="family-notification-outside",
    )
    add_outbox(
        session,
        status="DISPATCHED",
        created_at=datetime(2026, 11, 5, 9, tzinfo=UTC),
        key="outbox-1",
    )
    add_outbox(
        session,
        status="FAILED",
        created_at=datetime(2026, 11, 6, 9, tzinfo=UTC),
        key="outbox-2",
    )
    add_outbox(
        session,
        status="PENDING",
        created_at=datetime(2026, 11, 7, 9, tzinfo=UTC),
        key="outbox-3",
    )

    session.commit()
    return Seed(
        admin_id=admin.id,
        player_id=player.id,
        org_a_id=org_a.id,
        org_b_id=org_b.id,
        pii_email=pii_email,
    )


def request_family(
    api: TestClient,
    headers: dict[str, str],
    family: str,
    **overrides: str,
) -> dict[str, object]:
    params: dict[str, str] = {"from": FROM.isoformat(), "to": TO.isoformat()}
    params.update(overrides)
    response = api.get(f"{URL}/{family}", params=params, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body, dict)
    return body


def metrics_by_key(body: dict[str, object]) -> dict[str, dict[str, object]]:
    metrics = body["metrics"]
    assert isinstance(metrics, list)
    return {metric["key"]: metric for metric in metrics}


def test_families_require_platform_admin(client: TestClient, db_session: Session) -> None:
    seed = seed_dataset(db_session)
    params = {"from": FROM.isoformat(), "to": TO.isoformat()}

    assert client.get(URL).status_code == 401
    assert client.get(f"{URL}/liquidity", params=params).status_code == 401

    api = api_client(client, db_session, admin_id=seed.admin_id)
    player_headers = bearer(make_token(db_session, seed.player_id))

    index_denied = api.get(URL, headers=player_headers)
    assert index_denied.status_code == 403
    assert index_denied.json() == {"detail": {"code": "forbidden"}}

    family_denied = api.get(f"{URL}/liquidity", params=params, headers=player_headers)
    assert family_denied.status_code == 403

    admin_headers = bearer(make_token(db_session, seed.admin_id))
    assert api.get(URL, headers=admin_headers).status_code == 200
    assert api.get(f"{URL}/liquidity", params=params, headers=admin_headers).status_code == 200


def test_family_index_lists_six_families(client: TestClient, db_session: Session) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    response = api.get(URL, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"generated_at", "families"}
    assert [family["family"] for family in body["families"]] == FAMILY_KEYS

    for family in body["families"]:
        assert set(family) == {
            "family",
            "label",
            "available",
            "reason",
            "source",
            "definition",
            "metrics_total",
            "metrics_available",
        }
        assert family["source"] == "postgres"
        assert family["metrics_available"] <= family["metrics_total"]

    by_key = {family["family"]: family for family in body["families"]}
    assert by_key["reservations_finance"]["metrics_available"] == 7
    assert by_key["users_retention"]["metrics_available"] == 4
    assert by_key["liquidity"]["metrics_available"] < by_key["liquidity"]["metrics_total"]
    assert by_key["quality"]["metrics_available"] < by_key["quality"]["metrics_total"]
    assert by_key["notifications"]["metrics_available"] < by_key["notifications"]["metrics_total"]
    assert by_key["venues_b2b"]["metrics_available"] < by_key["venues_b2b"]["metrics_total"]


def test_liquidity_contract_and_unsupported_filter(client: TestClient, db_session: Session) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    body = request_family(api, headers, "liquidity")
    assert body["family"] == "liquidity"
    assert body["available"] is True
    assert body["reason"] is None
    assert body["source"] == "postgres"
    assert datetime.fromisoformat(body["period"]["from"].replace("Z", "+00:00")) == FROM
    assert datetime.fromisoformat(body["period"]["to"].replace("Z", "+00:00")) == TO
    assert body["filters"] == {"organization_id": None}

    metrics = metrics_by_key(body)
    assert metrics["queue_entries_created"]["value"] == 3
    assert metrics["queue_matched_rate"]["value"] == 66.67
    assert metrics["queue_abandoned_rate"]["value"] == 33.33
    assert metrics["queue_wait_p90_seconds"]["value"] == 168.0
    assert metrics["lobbies_created"]["value"] == 1
    assert metrics["matches_played"]["value"] == 1
    assert metrics["occupancy_rate"]["available"] is False
    assert metrics["occupancy_rate"]["value"] is None
    assert metrics["occupancy_rate"]["reason"] == "definition_pending"

    breakdown = body["breakdown"]
    assert breakdown["dimension"] == "day"
    assert breakdown["total"] == 3
    assert [row["bucket"] for row in breakdown["rows"]] == [
        "2026-11-05",
        "2026-11-10",
        "2026-11-11",
    ]
    assert breakdown["rows"][1]["values"] == {
        "queue_entries_created": 2,
        "queue_matched": 2,
        "lobbies_created": 0,
        "matches_played": 1,
    }
    assert breakdown["rows"][0]["values"]["lobbies_created"] == 1
    assert breakdown["limit"] == 50
    assert breakdown["offset"] == 0

    page = request_family(api, headers, "liquidity", limit="1", offset="2")
    assert page["breakdown"]["total"] == 3
    assert len(page["breakdown"]["rows"]) == 1
    assert page["breakdown"]["rows"][0]["bucket"] == "2026-11-11"

    blocked = request_family(api, headers, "liquidity", organization_id=str(seed.org_a_id))
    assert blocked["available"] is False
    assert blocked["reason"] == "filter_not_supported"
    assert blocked["breakdown"]["rows"] == []
    assert blocked["breakdown"]["total"] == 0
    for metric in blocked["metrics"]:
        assert metric["available"] is False
        assert metric["value"] is None
        assert metric["reason"] == "filter_not_supported"


def test_reservations_finance_values_period_and_organization_filter(
    client: TestClient, db_session: Session
) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    body = request_family(api, headers, "reservations_finance")
    metrics = metrics_by_key(body)
    assert metrics["confirmed_bookings"]["value"] == 2
    assert metrics["cancellation_rate"]["value"] == 33.33
    assert metrics["gmv_cents"]["value"] == 15000
    assert metrics["joga_revenue_cents"]["value"] == 1500
    assert metrics["average_ticket_cents"]["value"] == 7500.0
    assert metrics["refunds_cents"]["value"] == 1000
    assert metrics["financial_disputes_opened"]["value"] == 1
    assert metrics["gmv_cents"]["value"] != metrics["joga_revenue_cents"]["value"]

    breakdown = body["breakdown"]
    assert breakdown["dimension"] == "day"
    assert breakdown["total"] == 3
    by_day = {row["bucket"]: row["values"] for row in breakdown["rows"]}
    assert by_day["2026-11-01"] == {
        "confirmed_bookings": 1,
        "gmv_cents": 10000,
        "joga_revenue_cents": 1000,
        "refunds_cents": 0,
    }
    assert by_day["2026-11-13"] == {
        "confirmed_bookings": 0,
        "gmv_cents": 0,
        "joga_revenue_cents": 0,
        "refunds_cents": 1000,
    }

    first_page = request_family(api, headers, "reservations_finance", limit="2")
    assert len(first_page["breakdown"]["rows"]) == 2
    assert first_page["breakdown"]["total"] == 3

    org_a = request_family(api, headers, "reservations_finance", organization_id=str(seed.org_a_id))
    org_a_metrics = metrics_by_key(org_a)
    assert org_a["filters"] == {"organization_id": str(seed.org_a_id)}
    assert org_a_metrics["confirmed_bookings"]["value"] == 1
    assert org_a_metrics["cancellation_rate"]["value"] == 50.0
    assert org_a_metrics["gmv_cents"]["value"] == 10000
    assert org_a_metrics["joga_revenue_cents"]["value"] == 1000
    assert org_a_metrics["average_ticket_cents"]["value"] == 10000.0
    assert org_a_metrics["refunds_cents"]["value"] == 1000
    assert org_a_metrics["financial_disputes_opened"]["value"] == 1

    org_b = request_family(api, headers, "reservations_finance", organization_id=str(seed.org_b_id))
    org_b_metrics = metrics_by_key(org_b)
    assert org_b_metrics["confirmed_bookings"]["value"] == 1
    assert org_b_metrics["cancellation_rate"]["value"] == 0.0
    assert org_b_metrics["gmv_cents"]["value"] == 5000
    assert org_b_metrics["joga_revenue_cents"]["value"] == 500
    assert org_b_metrics["refunds_cents"]["value"] == 0
    assert org_b_metrics["financial_disputes_opened"]["value"] == 0

    outside = request_family(
        api,
        headers,
        "reservations_finance",
        **{
            "from": datetime(2026, 10, 1, tzinfo=UTC).isoformat(),
            "to": datetime(2026, 11, 1, tzinfo=UTC).isoformat(),
        },
    )
    outside_metrics = metrics_by_key(outside)
    assert outside_metrics["confirmed_bookings"]["value"] == 1
    assert outside_metrics["gmv_cents"]["value"] == 7000
    assert outside_metrics["joga_revenue_cents"]["value"] == 700

    assert seed.pii_email not in str(body)
    for forbidden in ("email", "phone", "cpf", "display_name", "user_id"):
        assert forbidden not in str(body)


def test_users_retention_contract_and_cohort(client: TestClient, db_session: Session) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    body = request_family(api, headers, "users_retention")
    metrics = metrics_by_key(body)
    assert metrics["new_accounts"]["value"] == 2
    assert metrics["active_users"]["value"] == 3
    assert metrics["returning_users"]["value"] == 1
    assert metrics["retention_rate"]["value"] == 100.0

    breakdown = body["breakdown"]
    assert breakdown["dimension"] == "day"
    buckets = {row["bucket"] for row in breakdown["rows"]}
    assert {"2026-11-01", "2026-11-05", "2026-11-06", "2026-11-10", "2026-11-11"} <= buckets

    blocked = request_family(api, headers, "users_retention", organization_id=str(seed.org_a_id))
    assert blocked["available"] is False
    assert blocked["reason"] == "filter_not_supported"


def test_quality_contract_and_unavailable_ratings(client: TestClient, db_session: Session) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    body = request_family(api, headers, "quality")
    metrics = metrics_by_key(body)
    assert body["available"] is True
    assert metrics["no_show_rate"]["value"] == 50.0
    assert metrics["disputed_matches"]["value"] == 1
    assert metrics["moderation_reports"]["value"] == 1
    assert metrics["booking_cancellations"]["value"] == 1
    assert metrics["average_rating"]["available"] is False
    assert metrics["average_rating"]["value"] is None
    assert metrics["average_rating"]["reason"] == "source_not_available"

    breakdown = body["breakdown"]
    assert breakdown["dimension"] == "day"
    assert breakdown["total"] == 3
    by_day = {row["bucket"]: row["values"] for row in breakdown["rows"]}
    assert by_day["2026-11-10"] == {
        "matches": 1,
        "no_shows": 1,
        "disputed_matches": 1,
        "moderation_reports": 0,
        "booking_cancellations": 0,
    }
    assert by_day["2026-11-11"]["moderation_reports"] == 1
    assert by_day["2026-11-04"]["booking_cancellations"] == 1


def test_notifications_contract_and_missing_receipts(
    client: TestClient, db_session: Session
) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    body = request_family(api, headers, "notifications")
    metrics = metrics_by_key(body)
    assert metrics["notifications_created"]["value"] == 3
    assert metrics["notifications_read"]["value"] == 2
    assert metrics["read_rate"]["value"] == 66.67
    assert metrics["push_dispatched"]["value"] == 1
    assert metrics["push_failed"]["value"] == 1
    assert metrics["push_dispatch_rate"]["value"] == 50.0
    assert metrics["push_delivery_rate"]["available"] is False
    assert metrics["push_delivery_rate"]["reason"] == "instrumentation_pending"

    breakdown = body["breakdown"]
    assert breakdown["dimension"] == "notification_kind"
    assert breakdown["total"] == 2
    by_kind = {row["bucket"]: row["values"] for row in breakdown["rows"]}
    assert by_kind["booking_confirmed"] == {
        "notifications_created": 2,
        "notifications_read": 1,
    }
    assert by_kind["match_reminder"] == {
        "notifications_created": 1,
        "notifications_read": 1,
    }

    page = request_family(api, headers, "notifications", limit="1")
    assert page["breakdown"]["total"] == 2
    assert len(page["breakdown"]["rows"]) == 1


def test_venues_b2b_contract_organization_isolation_and_pagination(
    client: TestClient, db_session: Session
) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    body = request_family(api, headers, "venues_b2b")
    metrics = metrics_by_key(body)
    assert metrics["organizations_created"]["value"] == 1
    assert metrics["venues_created"]["value"] == 1
    assert metrics["spaces_created"]["value"] == 1
    assert metrics["active_venues"]["value"] == 2
    assert metrics["active_spaces"]["value"] == 2
    assert metrics["confirmed_bookings"]["value"] == 2
    assert metrics["gmv_cents"]["value"] == 15000
    assert metrics["joga_revenue_cents"]["value"] == 1500
    assert metrics["occupancy_rate"]["available"] is False
    assert metrics["occupancy_rate"]["reason"] == "definition_pending"

    breakdown = body["breakdown"]
    assert breakdown["dimension"] == "organization"
    assert breakdown["total"] == 2
    by_org = {row["label"]: row for row in breakdown["rows"]}
    assert by_org["Arena Alfa"]["bucket"] == str(seed.org_a_id)
    assert by_org["Arena Alfa"]["values"] == {
        "venues": 1,
        "spaces": 1,
        "confirmed_bookings": 1,
        "gmv_cents": 10000,
        "joga_revenue_cents": 1000,
    }
    assert by_org["Arena Beta"]["values"]["gmv_cents"] == 5000

    org_a = request_family(api, headers, "venues_b2b", organization_id=str(seed.org_a_id))
    org_a_metrics = metrics_by_key(org_a)
    assert org_a_metrics["organizations_created"]["value"] == 1
    assert org_a_metrics["venues_created"]["value"] == 1
    assert org_a_metrics["active_venues"]["value"] == 1
    assert org_a_metrics["confirmed_bookings"]["value"] == 1
    assert org_a_metrics["gmv_cents"]["value"] == 10000
    assert org_a["breakdown"]["total"] == 1

    org_b = request_family(api, headers, "venues_b2b", organization_id=str(seed.org_b_id))
    org_b_metrics = metrics_by_key(org_b)
    assert org_b_metrics["organizations_created"]["value"] == 0
    assert org_b_metrics["venues_created"]["value"] == 0
    assert org_b_metrics["spaces_created"]["value"] == 0
    assert org_b_metrics["active_venues"]["value"] == 1
    assert org_b_metrics["confirmed_bookings"]["value"] == 1
    assert org_b_metrics["gmv_cents"]["value"] == 5000
    assert org_b["breakdown"]["total"] == 1

    page = request_family(api, headers, "venues_b2b", limit="1", offset="1")
    assert page["breakdown"]["total"] == 2
    assert len(page["breakdown"]["rows"]) == 1
    assert page["breakdown"]["rows"][0]["label"] == "Arena Beta"


def test_families_reject_invalid_period_organization_and_family(
    client: TestClient, db_session: Session
) -> None:
    seed = seed_dataset(db_session)
    api = api_client(client, db_session, admin_id=seed.admin_id)
    headers = bearer(make_token(db_session, seed.admin_id))

    invalid_period = api.get(
        f"{URL}/reservations_finance",
        params={"from": TO.isoformat(), "to": FROM.isoformat()},
        headers=headers,
    )
    assert invalid_period.status_code == 422
    assert invalid_period.json() == {"detail": {"code": "invalid_period"}}

    invalid_organization = api.get(
        f"{URL}/reservations_finance",
        params={
            "from": FROM.isoformat(),
            "to": TO.isoformat(),
            "organization_id": str(uuid.uuid4()),
        },
        headers=headers,
    )
    assert invalid_organization.status_code == 422
    assert invalid_organization.json() == {"detail": {"code": "invalid_organization"}}

    unknown = api.get(
        f"{URL}/inexistente",
        params={"from": FROM.isoformat(), "to": TO.isoformat()},
        headers=headers,
    )
    assert unknown.status_code == 422

    missing_window = api.get(f"{URL}/liquidity", headers=headers)
    assert missing_window.status_code == 422
