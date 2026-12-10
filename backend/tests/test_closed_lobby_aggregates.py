"""Agregados incluem a partida casual de lobby fechado (Q-61).

A partida de lobby fechado tem ``closed_lobby_id`` no lugar de ``lobby_id``;
estatística, insights e rede precisam contá-la pela mesma origem da reserva.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyParticipant
from app.modules.insights.service import build_overview
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matches.service import create_match_for_closed_lobby
from app.modules.matchmaking.models import Lobby
from app.modules.network.service import build_summary
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.profile.models import SportFormat
from app.modules.stats.service import (
    court_history,
    network_cells,
    network_venues,
    player_totals,
)
from app.modules.venues.models import VenueSpace
from tests.helpers_results import make_format, make_token, make_user

WHEN = datetime(2026, 11, 20, 22, 0, tzinfo=UTC)  # 19h em São Paulo
FROM = datetime(2026, 11, 1, tzinfo=UTC)
TO = datetime(2026, 12, 1, tzinfo=UTC)
LATER = WHEN + timedelta(hours=2)


def add_venue_space(
    session: Session,
    *,
    name: str = "Arena Fechada",
    city: str = "São Paulo",
) -> tuple[OrganizationVenue, VenueSpace]:
    organization = Organization(name=f"{name} {uuid.uuid4().hex[:8]}")
    session.add(organization)
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=name,
        city=city,
        state="SP",
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(organization_venue_id=venue.id, name=f"Quadra {name}")
    session.add(space)
    session.flush()
    return venue, space


def add_closed_lobby_match(
    session: Session,
    *,
    sport_format: SportFormat,
    venue: OrganizationVenue,
    space: VenueSpace,
    when: datetime,
    user_ids: list[uuid.UUID],
    with_booking: bool = True,
) -> Match:
    """Lobby fechado confirmado com a partida criada pelo fluxo real."""

    lobby = ClosedLobby(
        owner_id=user_ids[0],
        format_id=sport_format.id,
        format_version=1,
        court_type="PRIVATE" if with_booking else "PUBLIC",
        status="CONFIRMED",
        level="intermediate",
        scheduled_start_at=when,
        scheduled_end_at=when + timedelta(minutes=60),
        duration_minutes=60,
        min_players=2,
        max_players=max(2, len(user_ids)),
        venue_id=venue.id,
        space_id=space.id,
    )
    session.add(lobby)
    session.flush()
    if with_booking:
        booking = Booking(
            closed_lobby_id=lobby.id,
            organization_id=venue.organization_id,
            organization_venue_id=venue.id,
            venue_space_id=space.id,
            status="COMPLETED",
            starts_at=when,
            ends_at=when + timedelta(minutes=60),
            price_cents=0,
            venue_price_cents=0,
            fee_cents=0,
            total_cents=0,
            seats=len(user_ids),
            policy_version="v1",
            cancellation_policy="standard",
        )
        session.add(booking)
        session.flush()
        lobby.booking_id = booking.id
    participants = [
        ClosedLobbyParticipant(
            lobby_id=lobby.id,
            user_id=user_id,
            team=1 if index % 2 == 0 else 2,
            level="intermediate",
        )
        for index, user_id in enumerate(user_ids)
    ]
    session.add_all(participants)
    session.flush()
    match = create_match_for_closed_lobby(session, lobby, participants, now=when)
    match.state = "FINALIZED"
    match.final_result = "TEAM_1"
    match.finalized_at = when + timedelta(minutes=60)
    for row in session.query(MatchParticipant).filter(MatchParticipant.match_id == match.id):
        row.status = "checked_in"
        row.checked_in_at = when
    session.flush()
    return match


def add_matchmaking_match(
    session: Session,
    *,
    sport_format: SportFormat,
    space: VenueSpace,
    when: datetime,
    user_id: uuid.UUID,
) -> Match:
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="completed",
        court_preference="ANY",
        scheduled_start_at=when,
        scheduled_end_at=when + timedelta(minutes=60),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        algorithm_version="level_v1",
    )
    session.add(lobby)
    session.flush()
    session.add(
        Booking(
            lobby_id=lobby.id,
            organization_id=uuid.uuid4(),
            organization_venue_id=space.organization_venue_id,
            venue_space_id=space.id,
            starts_at=when,
            ends_at=when + timedelta(minutes=60),
            price_cents=0,
            seats=10,
            policy_version="v1",
            cancellation_policy="standard",
        )
    )
    match = Match(
        lobby_id=lobby.id,
        state="FINALIZED",
        scheduled_start_at=when,
        scheduled_end_at=when + timedelta(minutes=60),
        confirmation_deadline=when - timedelta(hours=24),
        check_in_opens_at=when - timedelta(hours=1),
        check_in_deadline=when - timedelta(minutes=30),
        substitution_deadline=when - timedelta(minutes=15),
        final_result="TEAM_1",
        finalized_at=when + timedelta(minutes=60),
    )
    session.add(match)
    session.flush()
    session.add(
        MatchParticipant(
            match_id=match.id,
            user_id=user_id,
            team=1,
            level="intermediate",
            status="checked_in",
        )
    )
    session.flush()
    return match


def test_player_totals_and_courts_use_closed_lobby_format_and_court(
    db_session: Session,
) -> None:
    player = make_user(db_session)
    opponent = make_user(db_session)
    _, football = make_format(db_session)
    venue, space = add_venue_space(db_session)
    add_closed_lobby_match(
        db_session,
        sport_format=football,
        venue=venue,
        space=space,
        when=WHEN,
        user_ids=[player, opponent],
    )

    totals = player_totals(db_session, player)
    assert totals.matches == 1
    assert totals.wins == 1
    assert totals.formats[football.id] == 1
    assert totals.wins_by_format[football.id] == 1

    filtered = player_totals(db_session, player, format_id=football.id)
    assert filtered.matches == 1

    courts = court_history(db_session, player)
    assert [(court.space_id, court.matches, court.wins) for court in courts] == [(space.id, 1, 1)]


def test_matchmaking_match_keeps_counting_beside_closed_lobby(db_session: Session) -> None:
    player = make_user(db_session)
    opponent = make_user(db_session)
    _, football = make_format(db_session)
    venue, space = add_venue_space(db_session)
    add_matchmaking_match(
        db_session,
        sport_format=football,
        space=space,
        when=WHEN + timedelta(days=1),
        user_id=player,
    )
    add_closed_lobby_match(
        db_session,
        sport_format=football,
        venue=venue,
        space=space,
        when=WHEN,
        user_ids=[player, opponent],
    )

    totals = player_totals(db_session, player)
    assert totals.matches == 2
    assert totals.wins == 2
    assert totals.formats[football.id] == 2

    courts = court_history(db_session, player)
    assert len(courts) == 1
    assert courts[0].space_id == space.id
    assert courts[0].matches == 2


def test_network_stats_include_closed_lobby_with_and_without_booking(
    db_session: Session,
) -> None:
    player = make_user(db_session)
    opponent = make_user(db_session)
    _, football = make_format(db_session)
    venue, space = add_venue_space(db_session)
    for _ in range(20):
        add_closed_lobby_match(
            db_session,
            sport_format=football,
            venue=venue,
            space=space,
            when=WHEN,
            user_ids=[player, opponent],
            with_booking=False,
        )

    venues, sample = network_venues(db_session, now=LATER)
    assert sample == 20
    assert venues == [(space.id, space.name, 20, "média")]

    cells, _ = network_cells(db_session, now=LATER)
    assert [(cell.space_id, cell.band, cell.matches) for cell in cells] == [(space.id, "noite", 20)]


def test_network_summary_counts_closed_lobby_matches(db_session: Session) -> None:
    player = make_user(db_session)
    opponent = make_user(db_session)
    _, football = make_format(db_session)
    venue, space = add_venue_space(db_session)
    for _ in range(3):
        add_closed_lobby_match(
            db_session,
            sport_format=football,
            venue=venue,
            space=space,
            when=WHEN,
            user_ids=[player, opponent],
        )
    for _ in range(2):
        add_closed_lobby_match(
            db_session,
            sport_format=football,
            venue=venue,
            space=space,
            when=WHEN,
            user_ids=[player, opponent],
            with_booking=False,
        )

    summary = build_summary(db_session, now=LATER)
    assert summary.available is True
    assert summary.sample_size == 8  # 3 reservas + 5 partidas
    court = summary.courts[0]
    assert court.court_id == space.id
    assert court.matches == 5
    assert court.lobbies == 3
    assert sum(point.matches for point in summary.movement) == 5


def test_insights_include_closed_lobby_in_cards_and_filters(db_session: Session) -> None:
    player = make_user(db_session)
    opponent = make_user(db_session)
    _, football = make_format(db_session)
    venue, space = add_venue_space(db_session)
    add_closed_lobby_match(
        db_session,
        sport_format=football,
        venue=venue,
        space=space,
        when=WHEN,
        user_ids=[player, opponent],
    )

    def cards(**filters: str) -> dict[str, object]:
        overview = build_overview(
            db_session,
            from_at=FROM,
            to_at=TO,
            **filters,
        )
        return {card.key: card.value for card in overview.cards}

    assert cards()["matches_played"] == 1
    assert cards()["unique_players"] == 2
    assert cards()["no_show_rate"] == 0.0
    assert cards(sport="futebol")["matches_played"] == 1
    assert cards(city="São Paulo")["matches_played"] == 1
    assert cards(city="Rio de Janeiro")["matches_played"] == 0
    # O lobby fechado é casual e nunca aparece no filtro ranqueado.
    assert cards(mode="casual")["matches_played"] == 1
    assert cards(mode="ranked")["matches_played"] == 0


def test_stats_endpoint_includes_closed_lobby_without_player_ids(
    client: TestClient, db_session: Session
) -> None:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    player = make_user(db_session)
    opponent = make_user(db_session)
    _, football = make_format(db_session)
    venue, space = add_venue_space(db_session)
    add_closed_lobby_match(
        db_session,
        sport_format=football,
        venue=venue,
        space=space,
        when=WHEN,
        user_ids=[player, opponent],
    )
    token = make_token(db_session, player)

    response = client.get(
        "/api/v1/me/stats",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["totals"]["matches"] == 1
    assert body["totals"]["wins"] == 1
    assert body["by_format"][0]["format_id"] == str(football.id)
    assert "user_id" not in response.text
    assert str(player) not in response.text
    assert str(opponent) not in response.text
