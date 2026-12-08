"""Painel de insights: guarda, contrato, janela, filtros e privacidade."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking
from app.modules.closed_lobbies.models import ClosedLobby
from app.modules.identity.models import User
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.passes.models import PassSubscription
from app.modules.profile.models import SportFormat, UserRegion, Venue
from app.modules.tickets.models import (
    TicketLedgerEntry,
    TicketLot,
    TicketPack,
    TicketPurchase,
)
from app.modules.venues.models import VenueSpace
from tests.helpers_results import make_format, make_token

URL = "/api/v1/admin/insights/overview"
FROM = datetime(2026, 11, 1, tzinfo=UTC)
TO = datetime(2026, 12, 1, tzinfo=UTC)
CARD_KEYS = [
    "matches_played",
    "unique_players",
    "new_accounts",
    "activated_users",
    "confirmed_bookings",
    "cancellation_rate",
    "queue_match_rate",
    "queue_wait_p90",
    "no_show_rate",
    "gmv_cents",
    "joga_revenue_cents",
    "tickets_passes",
]


@dataclass(frozen=True)
class Seed:
    pii_email: str
    pii_tag: str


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
    city: str | None = None,
    email: str | None = None,
) -> User:
    user = User(status="active", created_at=created_at, email=email)
    session.add(user)
    session.flush()
    if city is not None:
        session.add(
            UserRegion(
                user_id=user.id,
                source="cep",
                cep="01001000",
                city=city,
                state="SP",
                radius_km=10,
                center_lat=-23.55,
                center_lng=-46.63,
            )
        )
    session.flush()
    return user


def add_city_assets(
    session: Session, *, name: str, city: str
) -> tuple[Venue, OrganizationVenue, VenueSpace]:
    venue = Venue(
        name=name,
        kind="public",
        city=city,
        state="SP",
        lat=-23.55,
        lng=-46.63,
    )
    organization = Organization(name=name)
    session.add_all([venue, organization])
    session.flush()
    organization_venue = OrganizationVenue(
        organization_id=organization.id,
        venue_id=venue.id,
        name=name,
        city=city,
        state="SP",
    )
    session.add(organization_venue)
    session.flush()
    space = VenueSpace(organization_venue_id=organization_venue.id, name=f"Quadra {name}")
    session.add(space)
    session.flush()
    return venue, organization_venue, space


def add_match(
    session: Session,
    *,
    sport_format: SportFormat,
    mode: str,
    venue: Venue,
    scheduled_start: datetime,
    participants: list[tuple[uuid.UUID, str]],
) -> Match:
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode=mode,
        status="completed",
        court_preference="PRIVATE_ONLY",
        scheduled_start_at=scheduled_start,
        scheduled_end_at=scheduled_start + timedelta(minutes=60),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        venue_id=venue.id,
        algorithm_version="level_v1",
    )
    session.add(lobby)
    session.flush()
    match = Match(
        lobby_id=lobby.id,
        state="FINALIZED",
        scheduled_start_at=scheduled_start,
        scheduled_end_at=scheduled_start + timedelta(minutes=60),
        confirmation_deadline=scheduled_start - timedelta(hours=24),
        check_in_opens_at=scheduled_start - timedelta(hours=1),
        check_in_deadline=scheduled_start - timedelta(minutes=30),
        substitution_deadline=scheduled_start - timedelta(minutes=15),
        final_result="TEAM_1",
        finalized_at=scheduled_start + timedelta(minutes=60),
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
    organization_venue: OrganizationVenue,
    space: VenueSpace,
    starts_at: datetime,
    total_cents: int,
    fee_cents: int,
    status: str,
    created_at: datetime,
    confirmed_at: datetime,
    cancelled_at: datetime | None = None,
    lobby_id: uuid.UUID | None = None,
    closed_lobby_id: uuid.UUID | None = None,
) -> Booking:
    booking = Booking(
        lobby_id=lobby_id,
        closed_lobby_id=closed_lobby_id,
        organization_id=organization_venue.organization_id,
        organization_venue_id=organization_venue.id,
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
    lobby_id: uuid.UUID | None = None,
    closed_at: datetime | None = None,
    close_reason: str | None = None,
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


def seed_dataset(session: Session) -> Seed:
    pii_email = "leak@example.com"
    u1 = add_user(session, datetime(2026, 11, 5, tzinfo=UTC), city="São Paulo", email=pii_email)
    u2 = add_user(session, datetime(2026, 11, 6, tzinfo=UTC), city="São Paulo")
    u3 = add_user(session, datetime(2026, 10, 1, tzinfo=UTC), city="São Paulo")
    u4 = add_user(session, datetime(2026, 11, 15, tzinfo=UTC), city="Rio de Janeiro")
    u5 = add_user(session, datetime(2026, 11, 20, tzinfo=UTC), city="São Paulo")
    session.flush()

    venue_sp, org_venue_sp, space_sp = add_city_assets(
        session, name="Arena Paulista", city="São Paulo"
    )
    venue_rio, org_venue_rio, space_rio = add_city_assets(
        session, name="Arena Carioca", city="Rio de Janeiro"
    )

    _, football = make_format(session, sport_slug="futebol", team_size=2)
    _, basketball = make_format(session, sport_slug="basquete", team_size=2)

    match1 = add_match(
        session,
        sport_format=football,
        mode="casual",
        venue=venue_sp,
        scheduled_start=datetime(2026, 11, 10, 20, tzinfo=UTC),
        participants=[(u1.id, "checked_in"), (u2.id, "checked_in"), (u3.id, "no_show")],
    )
    match2 = add_match(
        session,
        sport_format=basketball,
        mode="ranked",
        venue=venue_rio,
        scheduled_start=datetime(2026, 11, 20, 20, tzinfo=UTC),
        participants=[(u4.id, "checked_in")],
    )
    add_match(
        session,
        sport_format=football,
        mode="casual",
        venue=venue_sp,
        scheduled_start=datetime(2026, 10, 15, 20, tzinfo=UTC),
        participants=[(u3.id, "checked_in")],
    )

    add_booking(
        session,
        organization_venue=org_venue_sp,
        space=space_sp,
        lobby_id=match1.lobby_id,
        starts_at=datetime(2026, 11, 10, 20, tzinfo=UTC),
        total_cents=10000,
        fee_cents=1000,
        status="COMPLETED",
        created_at=datetime(2026, 11, 1, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 12, tzinfo=UTC),
    )
    add_booking(
        session,
        organization_venue=org_venue_rio,
        space=space_rio,
        lobby_id=match2.lobby_id,
        starts_at=datetime(2026, 11, 20, 20, tzinfo=UTC),
        total_cents=5000,
        fee_cents=500,
        status="CONFIRMED",
        created_at=datetime(2026, 11, 2, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 22, tzinfo=UTC),
    )
    cancelled_lobby = Lobby(
        format_id=football.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="cancelled",
        court_preference="PRIVATE_ONLY",
        scheduled_start_at=datetime(2026, 11, 27, 20, tzinfo=UTC),
        scheduled_end_at=datetime(2026, 11, 27, 21, tzinfo=UTC),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        venue_id=venue_sp.id,
        algorithm_version="level_v1",
    )
    session.add(cancelled_lobby)
    session.flush()
    add_booking(
        session,
        organization_venue=org_venue_sp,
        space=space_sp,
        lobby_id=cancelled_lobby.id,
        starts_at=datetime(2026, 11, 27, 20, tzinfo=UTC),
        total_cents=3000,
        fee_cents=300,
        status="CANCELLED_BY_PLAYER",
        created_at=datetime(2026, 11, 3, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 3, tzinfo=UTC),
        cancelled_at=datetime(2026, 11, 4, tzinfo=UTC),
    )

    closed_lobby = ClosedLobby(
        owner_id=u2.id,
        format_id=basketball.id,
        format_version=1,
        court_type="PRIVATE",
        status="CONFIRMED",
        level="intermediate",
        scheduled_start_at=datetime(2026, 11, 25, 20, tzinfo=UTC),
        scheduled_end_at=datetime(2026, 11, 25, 21, tzinfo=UTC),
        duration_minutes=60,
        min_players=2,
        max_players=4,
        venue_id=org_venue_rio.id,
        space_id=space_rio.id,
    )
    session.add(closed_lobby)
    session.flush()
    add_booking(
        session,
        organization_venue=org_venue_rio,
        space=space_rio,
        closed_lobby_id=closed_lobby.id,
        starts_at=datetime(2026, 11, 25, 20, tzinfo=UTC),
        total_cents=4000,
        fee_cents=400,
        status="CONFIRMED",
        created_at=datetime(2026, 11, 5, tzinfo=UTC),
        confirmed_at=datetime(2026, 11, 25, tzinfo=UTC),
    )

    add_queue_entry(
        session,
        user_id=u1.id,
        sport_format=football,
        created_at=datetime(2026, 11, 10, 9, tzinfo=UTC),
        status="matched",
        matched_at=datetime(2026, 11, 10, 9, 1, tzinfo=UTC),
        lobby_id=match1.lobby_id,
    )
    add_queue_entry(
        session,
        user_id=u2.id,
        sport_format=football,
        created_at=datetime(2026, 11, 10, 9, tzinfo=UTC),
        status="matched",
        matched_at=datetime(2026, 11, 10, 9, 2, tzinfo=UTC),
        lobby_id=match1.lobby_id,
    )
    add_queue_entry(
        session,
        user_id=u5.id,
        sport_format=football,
        created_at=datetime(2026, 11, 11, 9, tzinfo=UTC),
        status="expired",
        closed_at=datetime(2026, 11, 11, 9, 30, tzinfo=UTC),
        close_reason="expired",
    )
    add_queue_entry(
        session,
        user_id=u1.id,
        sport_format=football,
        created_at=datetime(2026, 10, 1, 9, tzinfo=UTC),
        status="matched",
        matched_at=datetime(2026, 10, 1, 9, 1, tzinfo=UTC),
    )

    pack = session.scalar(select(TicketPack))
    assert pack is not None
    session.add(
        TicketPurchase(
            user_id=u1.id,
            pack_id=pack.id,
            tickets=10,
            amount_cents=5000,
            status="paid",
            created_at=datetime(2026, 11, 5, tzinfo=UTC),
            paid_at=datetime(2026, 11, 5, tzinfo=UTC),
        )
    )
    session.add(
        TicketLot(
            user_id=u1.id,
            source="purchase",
            original_amount=10,
            remaining=6,
            unit_price_cents=500,
            expires_at=datetime(2027, 1, 1, tzinfo=UTC),
        )
    )
    session.add(
        TicketLot(
            user_id=u2.id,
            source="purchase",
            original_amount=5,
            remaining=5,
            unit_price_cents=500,
            expires_at=datetime(2026, 10, 1, tzinfo=UTC),
        )
    )
    session.add(
        TicketLedgerEntry(
            user_id=u1.id,
            amount=-4,
            source="consumption",
            idempotency_key="test-insights-consumption",
            created_at=datetime(2026, 11, 6, tzinfo=UTC),
        )
    )
    session.add(
        PassSubscription(
            user_id=u1.id,
            plan_code="test-insights-pass",
            tickets_per_month=4,
            amount_cents=1200,
            cycle_months=1,
            unit_price_cents=300,
            status="active",
            starts_at=datetime(2026, 11, 1, tzinfo=UTC),
            ends_at=datetime(2027, 1, 1, tzinfo=UTC),
        )
    )
    session.commit()
    return Seed(pii_email=pii_email, pii_tag=u1.tag)


def get_cards(body: dict[str, object]) -> dict[str, dict[str, object]]:
    cards = body["cards"]
    assert isinstance(cards, list)
    return {card["key"]: card for card in cards}


def request_overview(
    api: TestClient,
    headers: dict[str, str],
    **overrides: str,
) -> dict[str, object]:
    params: dict[str, str] = {"from": FROM.isoformat(), "to": TO.isoformat()}
    params.update(overrides)
    response = api.get(URL, params=params, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body, dict)
    return body


def test_overview_requires_platform_admin(client: TestClient, db_session: Session) -> None:
    admin = add_user(db_session, datetime(2026, 10, 1, tzinfo=UTC))
    player = add_user(db_session, datetime(2026, 10, 1, tzinfo=UTC))
    params = {"from": FROM.isoformat(), "to": TO.isoformat()}

    assert client.get(URL, params=params).status_code == 401

    api = api_client(client, db_session, admin_id=admin.id)
    denied = api.get(URL, params=params, headers=bearer(make_token(db_session, player.id)))
    assert denied.status_code == 403
    assert denied.json() == {"detail": {"code": "forbidden"}}

    allowed = api.get(URL, params=params, headers=bearer(make_token(db_session, admin.id)))
    assert allowed.status_code == 200, allowed.text


def test_overview_contract_and_values(client: TestClient, db_session: Session) -> None:
    seed = seed_dataset(db_session)
    admin = add_user(db_session, datetime(2026, 10, 1, tzinfo=UTC))
    db_session.commit()
    api = api_client(client, db_session, admin_id=admin.id)
    headers = bearer(make_token(db_session, admin.id))

    response = api.get(
        URL,
        params={"from": FROM.isoformat(), "to": TO.isoformat()},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()

    assert set(body) == {"period", "generated_at", "filters", "cards"}
    assert set(body["period"]) == {"from", "to"}
    assert set(body["filters"]) == {"sport", "city", "mode"}
    assert body["filters"] == {"sport": None, "city": None, "mode": None}
    assert [card["key"] for card in body["cards"]] == CARD_KEYS

    card_fields = {
        "key",
        "label",
        "value",
        "unit",
        "source",
        "available",
        "definition",
        "reason",
    }
    for card in body["cards"]:
        assert set(card) == card_fields
        assert card["source"] == "postgres"

    cards = get_cards(body)
    assert cards["matches_played"]["value"] == 2
    assert cards["unique_players"]["value"] == 3
    assert cards["new_accounts"]["value"] == 4
    assert cards["activated_users"]["value"] is None
    assert cards["activated_users"]["available"] is False
    assert cards["activated_users"]["reason"] == "instrumentation_pending"
    assert cards["confirmed_bookings"]["value"] == 3
    assert cards["cancellation_rate"]["value"] == 25.0
    assert cards["queue_match_rate"]["value"] == 66.67
    assert cards["queue_wait_p90"]["value"] == 114.0
    assert cards["no_show_rate"]["value"] == 25.0
    assert cards["gmv_cents"]["value"] == 19000
    assert cards["joga_revenue_cents"]["value"] == 1900
    assert cards["tickets_passes"]["value"] == {
        "tickets_sold": 10,
        "tickets_active": 6,
        "tickets_consumed": 4,
        "passes_active": 1,
    }

    # GMV e receita nunca são o mesmo número e a receita não é derivada do GMV.
    assert cards["gmv_cents"]["value"] != cards["joga_revenue_cents"]["value"]

    assert seed.pii_email not in response.text
    assert seed.pii_tag not in response.text
    for forbidden in ("email", "phone", "cpf", "display_name", "user_id"):
        assert forbidden not in response.text


def test_overview_sport_city_and_mode_filters(client: TestClient, db_session: Session) -> None:
    seed_dataset(db_session)
    admin = add_user(db_session, datetime(2026, 10, 1, tzinfo=UTC))
    db_session.commit()
    api = api_client(client, db_session, admin_id=admin.id)
    headers = bearer(make_token(db_session, admin.id))

    city_body = request_overview(api, headers, city="São Paulo")
    city_cards = get_cards(city_body)
    assert city_body["filters"] == {"sport": None, "city": "São Paulo", "mode": None}
    assert city_cards["matches_played"]["value"] == 1
    assert city_cards["unique_players"]["value"] == 2
    assert city_cards["new_accounts"]["value"] == 3
    assert city_cards["no_show_rate"]["value"] == 33.33
    assert city_cards["confirmed_bookings"]["value"] == 1
    assert city_cards["gmv_cents"]["value"] == 10000
    assert city_cards["joga_revenue_cents"]["value"] == 1000
    assert city_cards["cancellation_rate"]["value"] == 50.0
    for key in ("queue_match_rate", "queue_wait_p90", "tickets_passes"):
        assert city_cards[key]["available"] is False
        assert city_cards[key]["value"] is None
        assert city_cards[key]["reason"] == "filter_not_supported"

    sport_body = request_overview(api, headers, sport="futebol")
    sport_cards = get_cards(sport_body)
    assert sport_cards["matches_played"]["value"] == 1
    assert sport_cards["unique_players"]["value"] == 2
    assert sport_cards["no_show_rate"]["value"] == 33.33
    assert sport_cards["queue_match_rate"]["value"] == 66.67
    assert sport_cards["queue_wait_p90"]["value"] == 114.0
    assert sport_cards["confirmed_bookings"]["value"] == 1
    assert sport_cards["gmv_cents"]["value"] == 10000
    assert sport_cards["new_accounts"]["available"] is False
    assert sport_cards["new_accounts"]["reason"] == "filter_not_supported"

    basket_body = request_overview(api, headers, sport="basquete")
    basket_cards = get_cards(basket_body)
    assert basket_cards["matches_played"]["value"] == 1
    assert basket_cards["unique_players"]["value"] == 1
    assert basket_cards["confirmed_bookings"]["value"] == 2
    assert basket_cards["gmv_cents"]["value"] == 9000
    assert basket_cards["joga_revenue_cents"]["value"] == 900

    both_body = request_overview(api, headers, sport="futebol", city="São Paulo")
    both_cards = get_cards(both_body)
    assert both_cards["matches_played"]["value"] == 1
    assert both_cards["confirmed_bookings"]["value"] == 1
    assert both_cards["gmv_cents"]["value"] == 10000

    mode_body = request_overview(api, headers, mode="ranked")
    mode_cards = get_cards(mode_body)
    assert mode_cards["matches_played"]["value"] == 1
    assert mode_cards["unique_players"]["value"] == 1
    assert mode_cards["no_show_rate"]["value"] == 0.0
    assert mode_cards["queue_match_rate"]["available"] is True
    assert mode_cards["queue_match_rate"]["value"] is None
    assert mode_cards["queue_wait_p90"]["value"] is None
    for key in (
        "new_accounts",
        "confirmed_bookings",
        "cancellation_rate",
        "gmv_cents",
        "joga_revenue_cents",
        "tickets_passes",
    ):
        assert mode_cards[key]["available"] is False
        assert mode_cards[key]["reason"] == "filter_not_supported"

    rio_body = request_overview(api, headers, city="Rio de Janeiro")
    rio_cards = get_cards(rio_body)
    assert rio_cards["matches_played"]["value"] == 1
    assert rio_cards["confirmed_bookings"]["value"] == 2
    assert rio_cards["gmv_cents"]["value"] == 9000
    assert rio_cards["joga_revenue_cents"]["value"] == 900
    assert rio_cards["cancellation_rate"]["value"] == 0.0


def test_overview_rejects_invalid_period_and_sport(client: TestClient, db_session: Session) -> None:
    admin = add_user(db_session, datetime(2026, 10, 1, tzinfo=UTC))
    db_session.commit()
    api = api_client(client, db_session, admin_id=admin.id)
    headers = bearer(make_token(db_session, admin.id))

    invalid_period = api.get(
        URL,
        params={"from": TO.isoformat(), "to": FROM.isoformat()},
        headers=headers,
    )
    assert invalid_period.status_code == 422
    assert invalid_period.json() == {"detail": {"code": "invalid_period"}}

    unknown_sport = api.get(
        URL,
        params={"from": FROM.isoformat(), "to": TO.isoformat(), "sport": "curling"},
        headers=headers,
    )
    assert unknown_sport.status_code == 422
    assert unknown_sport.json() == {"detail": {"code": "invalid_sport"}}

    missing_window = api.get(URL, headers=headers)
    assert missing_window.status_code == 422
