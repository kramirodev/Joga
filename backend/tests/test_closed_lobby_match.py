"""Partida casual do lobby fechado confirmado (ADR 0081).

Cobre o vínculo ``matches.closed_lobby_id``: criação idempotente quando a
reserva confirma, check-in único refletido na presença da reserva e ausência de
MMR no resultado. Reaproveita as fábricas do fluxo de rateio e de quadra.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyParticipant
from app.modules.identity.clock import ensure_utc
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matches.service import MatchService, create_match_for_closed_lobby
from app.modules.ratings.models import CasualRatingAccount, RatingEvent
from app.modules.results.service import ResultsService
from tests.test_closed_lobby_court_api import (
    PUBLIC,
    START,
    add_public_space,
    bearer,
    run_poll,
    setup_lobby,
)
from tests.test_closed_lobby_settlement_api import (
    booking_for,
    booking_participant,
    select_private_court,
    settle,
)
from tests.test_closed_lobby_settlement_api import (
    setup_lobby as setup_private_lobby,
)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def confirmed_private_lobby(api: TestClient, session: Session) -> tuple[dict[str, object], Match]:
    context = setup_private_lobby(api, session, payment_split="OWNER_100", members=2)
    select_private_court(api, session, context)
    settle(api, context, str(context["owner_token"]))
    lobby_id = UUID(str(context["lobby"]["id"]))
    lobby = session.get(ClosedLobby, lobby_id)
    assert lobby is not None
    assert lobby.status == "CONFIRMED"
    match = session.scalars(select(Match).where(Match.closed_lobby_id == lobby_id)).one()
    return context, match


def test_confirmed_lobby_creates_one_ready_casual_match(
    api: TestClient,
    db_session: Session,
) -> None:
    context, match = confirmed_private_lobby(api, db_session)
    lobby_id = UUID(str(context["lobby"]["id"]))

    assert match.lobby_id is None
    assert match.closed_lobby_id == lobby_id
    assert match.state == "READY"
    assert ensure_utc(match.scheduled_start_at) == START

    expected = {
        (item.user_id, item.team, item.level)
        for item in db_session.scalars(
            select(ClosedLobbyParticipant).where(ClosedLobbyParticipant.lobby_id == lobby_id)
        )
    }
    rows = list(
        db_session.scalars(select(MatchParticipant).where(MatchParticipant.match_id == match.id))
    )
    assert {(row.user_id, row.team, row.level) for row in rows} == expected
    assert {row.status for row in rows} == {"confirmed"}
    assert {row.team for row in rows} == {1, 2}

    # Partidas do jogador inclui a partida criada; idempotência por origem.
    listed = db_session.scalars(
        select(Match)
        .join(MatchParticipant, MatchParticipant.match_id == Match.id)
        .where(MatchParticipant.user_id == context["owner_id"])
    ).all()
    assert match.id in {item.id for item in listed}

    lobby = db_session.get(ClosedLobby, lobby_id)
    assert lobby is not None
    again = create_match_for_closed_lobby(
        db_session,
        lobby,
        list(
            db_session.scalars(
                select(ClosedLobbyParticipant).where(ClosedLobbyParticipant.lobby_id == lobby_id)
            )
        ),
    )
    assert again.id == match.id
    assert (
        db_session.scalar(
            select(func.count()).select_from(Match).where(Match.closed_lobby_id == lobby_id)
        )
        == 1
    )


def test_check_in_is_the_only_one_and_marks_booking_presence(
    api: TestClient,
    db_session: Session,
) -> None:
    context, match = confirmed_private_lobby(api, db_session)
    owner_id = UUID(str(context["owner_id"]))
    booking = booking_for(db_session, UUID(str(context["lobby"]["id"])))
    presence_before = booking_participant(db_session, booking.id, owner_id)
    assert presence_before.presence_status == "PENDING"

    service = MatchService(db_session)
    service.check_in(match.id, owner_id, now=START - timedelta(minutes=45))

    participant = db_session.scalars(
        select(MatchParticipant).where(
            MatchParticipant.match_id == match.id,
            MatchParticipant.user_id == owner_id,
        )
    ).one()
    assert participant.status == "checked_in"

    presence = booking_participant(db_session, booking.id, owner_id)
    assert presence.presence_status == "PRESENT"
    assert presence.presence_method == "MATCH_CHECK_IN"
    assert presence.presence_confirmed_at is not None

    # Repetir o check-in é idempotente e não mexe na reserva de novo.
    service.check_in(match.id, owner_id, now=START - timedelta(minutes=44))


def test_advance_starts_match_when_both_teams_checked_in(
    api: TestClient,
    db_session: Session,
) -> None:
    context, match = confirmed_private_lobby(api, db_session)
    service = MatchService(db_session)
    for user_id in (context["owner_id"], context["member_ids"][0]):  # type: ignore[index]
        service.check_in(match.id, UUID(str(user_id)), now=START - timedelta(minutes=45))

    service.advance(now=START)

    db_session.refresh(match)
    assert match.state == "IN_PROGRESS"


def test_decline_requires_leaving_the_closed_lobby(
    api: TestClient,
    db_session: Session,
) -> None:
    context, match = confirmed_private_lobby(api, db_session)
    owner_id = UUID(str(context["owner_id"]))
    response = api.post(
        f"/api/v1/matches/{match.id}/decline",
        headers=bearer(str(context["owner_token"])),
    )
    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "use_closed_lobby_leave"}

    db_session.refresh(match)
    assert match.state == "READY"
    participant = db_session.scalars(
        select(MatchParticipant).where(
            MatchParticipant.match_id == match.id,
            MatchParticipant.user_id == owner_id,
        )
    ).one()
    assert participant.status == "confirmed"


def test_result_does_not_apply_mmr_or_casual_rating(
    api: TestClient,
    db_session: Session,
) -> None:
    _, match = confirmed_private_lobby(api, db_session)
    match.state = "FINALIZED"
    match.final_result = "TEAM_1"
    db_session.flush()

    ResultsService(db_session)._apply_rating(match, START + timedelta(hours=1))

    assert (
        db_session.scalar(
            select(func.count()).select_from(RatingEvent).where(RatingEvent.match_id == match.id)
        )
        == 0
    )
    assert db_session.scalar(select(func.count()).select_from(CasualRatingAccount)) == 0


def test_cancelled_lobby_does_not_create_match(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_private_lobby(api, db_session, payment_split="OWNER_100", members=2)
    lobby_id = context["lobby"]["id"]
    cancelled = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/cancel",
        headers=bearer(str(context["owner_token"])),
    )
    assert cancelled.status_code == 200, cancelled.text

    assert (
        db_session.scalar(
            select(func.count())
            .select_from(Match)
            .where(Match.closed_lobby_id == UUID(str(lobby_id)))
        )
        == 0
    )


def test_public_court_confirmation_creates_match_without_booking(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, court_type="PUBLIC")
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_public_space(db_session, sport_id)
    run_poll(api, db_session, context, category=PUBLIC, who_decides="SYSTEM")
    lobby_id = context["lobby"]["id"]
    selected = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert selected.status_code == 200, selected.text

    lobby = db_session.get(ClosedLobby, UUID(str(lobby_id)))
    assert lobby is not None
    assert lobby.booking_id is None
    assert lobby.status == "CONFIRMED"
    match = db_session.scalars(
        select(Match).where(Match.closed_lobby_id == UUID(str(lobby_id)))
    ).one()
    assert match.state == "READY"
