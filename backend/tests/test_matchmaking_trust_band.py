"""Soft trust banding no matchmaking casual (ADR 0086)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.identity.models import User
from app.modules.matchmaking.models import Lobby, LobbyParticipant
from app.modules.matchmaking.service import MatchmakingService
from app.modules.profile.models import UserRegion, UserSportProfile
from app.modules.ratings.models import CasualRatingAccount, RatingAccount, TrustAccount
from tests.helpers_results import make_format, make_user
from tests.test_closed_lobby_queue_api import (
    RUN_NOW as LOBBY_NOW,
)
from tests.test_closed_lobby_queue_api import (
    enqueue_players,
    make_closed_lobby,
)

NOW = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)


def add_player(
    session: Session,
    format_id,  # noqa: ANN001
    *,
    trust: int,
    rating: float,
) -> object:
    user_id = make_user(session)
    session.add(
        UserRegion(
            user_id=user_id,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=10,
            center_lat=-23.55,
            center_lng=-46.63,
        )
    )
    session.add(
        UserSportProfile(
            user_id=user_id,
            format_id=format_id,
            level="intermediate",
            court_preference="ANY",
        )
    )
    session.add(TrustAccount(user_id=user_id, score=trust))
    session.add(
        CasualRatingAccount(
            user_id=user_id,
            format_id=format_id,
            rating=rating,
            matches_played=0,
        )
    )
    session.flush()
    return user_id


def enqueue(
    session: Session,
    format_id,  # noqa: ANN001
    entries: list[tuple[object, datetime]],
    *,
    mode: str = "casual",
) -> None:
    service = MatchmakingService(session)
    for user_id, created_at in entries:
        entry = service.enqueue(
            user_id,
            format_id,
            mode=mode,
            now=created_at,
        )
        entry.created_at = created_at
    session.flush()


def selected_users(session: Session) -> set[object]:
    lobby = session.scalars(select(Lobby)).one()
    return set(
        session.scalars(
            select(LobbyParticipant.user_id).where(LobbyParticipant.lobby_id == lobby.id)
        ).all()
    )


def test_short_wait_prefers_own_band_then_falls_back_to_rating(
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    base = add_player(db_session, sport_format.id, trust=100, rating=1500)
    medium = add_player(db_session, sport_format.id, trust=60, rating=1900)
    low = add_player(db_session, sport_format.id, trust=20, rating=1501)
    enqueue(
        db_session,
        sport_format.id,
        [
            (base, NOW - timedelta(seconds=1)),
            (medium, NOW),
            (low, NOW),
        ],
    )

    result = MatchmakingService(db_session).run_once(NOW)

    assert result.lobbies_formed == 1
    assert selected_users(db_session) == {base, low}


def test_after_expand_minutes_adjacent_band_is_preferred(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    base = add_player(db_session, sport_format.id, trust=100, rating=1500)
    medium = add_player(db_session, sport_format.id, trust=60, rating=1900)
    low = add_player(db_session, sport_format.id, trust=20, rating=1501)
    enqueue(
        db_session,
        sport_format.id,
        [
            (base, NOW - timedelta(minutes=4)),
            (medium, NOW),
            (low, NOW),
        ],
    )

    MatchmakingService(db_session).run_once(NOW)

    assert selected_users(db_session) == {base, medium}


def test_no_same_band_never_blocks_formation(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    base = add_player(db_session, sport_format.id, trust=100, rating=1500)
    low = add_player(db_session, sport_format.id, trust=20, rating=1501)
    enqueue(
        db_session,
        sport_format.id,
        [(base, NOW), (low, NOW)],
    )

    result = MatchmakingService(db_session).run_once(NOW)

    assert result.lobbies_formed == 1
    assert selected_users(db_session) == {base, low}


def test_closed_lobby_auto_ignores_trust_band(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=5)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(db_session, sport_format, owner_id=owner.id)
    entries = enqueue_players(db_session, sport_format, 9)
    for index, entry in enumerate(entries):
        db_session.add(
            TrustAccount(
                user_id=entry.user_id,
                score=100 if index % 2 == 0 else 10,
            )
        )
    db_session.flush()

    MatchmakingService(db_session).run_once(LOBBY_NOW)

    assert lobby.queue_join_mode == "AUTO"
    for entry in entries:
        db_session.refresh(entry)
        assert entry.status == "matched"
        assert entry.closed_lobby_id == lobby.id


def test_ranked_ignores_trust_band(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    base = add_player(db_session, sport_format.id, trust=100, rating=1500)
    medium = add_player(db_session, sport_format.id, trust=60, rating=1900)
    low = add_player(db_session, sport_format.id, trust=20, rating=1501)
    for user_id, rating in ((base, 1500.0), (medium, 1900.0), (low, 1501.0)):
        db_session.add(
            RatingAccount(
                user_id=user_id,
                format_id=sport_format.id,
                rating=rating,
                rating_deviation=80.0,
                volatility=0.06,
                matches_played=10,
            )
        )
    db_session.flush()
    enqueue(
        db_session,
        sport_format.id,
        [
            (base, NOW - timedelta(seconds=1)),
            (medium, NOW),
            (low, NOW),
        ],
        mode="ranked",
    )

    MatchmakingService(db_session).run_once(NOW)

    assert selected_users(db_session) == {base, low}
