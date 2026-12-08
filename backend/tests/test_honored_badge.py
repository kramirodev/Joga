"""Insígnia O Honrado (ELOS_E_INSIGNIAS + ADR 0084)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.matches.honors import MatchHonorService, award_honored_badge, honored_progress
from app.modules.matches.models import Match, MatchHonor, MatchParticipant
from app.modules.matchmaking.models import Lobby
from app.modules.season.models import Badge, PlayerBadge, Season
from app.modules.season.service import honored_badge, seed_current_season
from tests.helpers_results import make_format, make_token, make_user

NOW = datetime.now(UTC)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def current_season(session: Session) -> Season:
    return seed_current_season(session, now=NOW)


def add_match(
    session: Session,
    participants: list[uuid.UUID],
    *,
    finalized_at: datetime = NOW,
    state: str = "FINALIZED",
    absent: set[uuid.UUID] | None = None,
) -> Match:
    """Partida montada direto no banco para exercitar só a agregação."""

    _, sport_format = make_format(session)
    start = finalized_at - timedelta(hours=1)
    end = start + timedelta(minutes=60)
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="completed",
        court_preference="ANY",
        scheduled_start_at=start,
        scheduled_end_at=end,
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        algorithm_version="level_v1",
    )
    session.add(lobby)
    session.flush()
    match = Match(
        lobby_id=lobby.id,
        state=state,
        scheduled_start_at=start,
        scheduled_end_at=end,
        confirmation_deadline=start - timedelta(hours=24),
        check_in_opens_at=start - timedelta(hours=1),
        check_in_deadline=start - timedelta(minutes=30),
        substitution_deadline=start - timedelta(minutes=15),
        final_result="TEAM_1" if state == "FINALIZED" else None,
        finalized_at=finalized_at if state == "FINALIZED" else None,
    )
    session.add(match)
    session.flush()
    missing = absent or set()
    for index, user_id in enumerate(participants):
        present = user_id not in missing
        session.add(
            MatchParticipant(
                match_id=match.id,
                user_id=user_id,
                team=1 if index % 2 == 0 else 2,
                level="intermediate",
                status="checked_in" if present else "confirmed",
                confirmed_at=finalized_at,
                checked_in_at=finalized_at if present else None,
            )
        )
    session.flush()
    return match


def add_honor(
    session: Session,
    match: Match,
    *,
    honoree_id: uuid.UUID,
    voter_id: uuid.UUID,
) -> None:
    session.add(
        MatchHonor(
            match_id=match.id,
            voter_id=voter_id,
            honoree_id=honoree_id,
            created_at=match.finalized_at or NOW,
        )
    )
    session.flush()


def seed_honors(
    session: Session,
    *,
    valid_matches: int,
    honored_matches: int,
    players: int,
    finalized_at: datetime = NOW,
) -> tuple[uuid.UUID, list[uuid.UUID], list[Match]]:
    """Cria partidas válidas e distribui as honras entre jogadores distintos."""

    target = make_user(session, available=False)
    givers = [make_user(session, available=False) for _ in range(players)]
    assignments: list[list[uuid.UUID]] = [[] for _ in range(honored_matches)]
    for position, giver in enumerate(givers):
        assignments[position % honored_matches].append(giver)

    matches: list[Match] = []
    for index in range(valid_matches):
        assigned = assignments[index] if index < honored_matches else []
        filler = make_user(session, available=False)
        match = add_match(session, [target, filler, *assigned], finalized_at=finalized_at)
        for giver in assigned:
            add_honor(session, match, honoree_id=target, voter_id=giver)
        matches.append(match)
    return target, givers, matches


@pytest.mark.parametrize(
    ("valid_matches", "honored_matches", "players", "expected"),
    [
        (10, 4, 8, False),
        (10, 5, 8, True),
        (10, 5, 7, False),
        (9, 5, 8, False),
    ],
)
def test_honored_thresholds(
    db_session: Session,
    valid_matches: int,
    honored_matches: int,
    players: int,
    expected: bool,
) -> None:
    target, _, _ = seed_honors(
        db_session,
        valid_matches=valid_matches,
        honored_matches=honored_matches,
        players=players,
    )

    progress = honored_progress(db_session, target, current_season(db_session))
    assert progress.matches == honored_matches
    assert progress.players == players
    assert progress.valid_matches == valid_matches
    assert progress.eligible is expected

    awarded = award_honored_badge(db_session, user_id=target, now=NOW)
    assert (awarded is not None) is expected


def test_repeated_honors_count_distinct_matches_and_players(db_session: Session) -> None:
    season = current_season(db_session)
    target = make_user(db_session, available=False)
    repeated = [make_user(db_session, available=False) for _ in range(2)]

    matches = [add_match(db_session, [target, *repeated]) for _ in range(5)]
    for match in matches:
        for giver in repeated:
            add_honor(db_session, match, honoree_id=target, voter_id=giver)
    for _ in range(5):
        add_match(db_session, [target, make_user(db_session, available=False)])

    progress = honored_progress(db_session, target, season)
    assert (progress.matches, progress.players, progress.valid_matches) == (5, 2, 10)
    assert not progress.eligible

    extra = [make_user(db_session, available=False) for _ in range(6)]
    for index, giver in enumerate(extra):
        add_honor(
            db_session,
            matches[index % len(matches)],
            honoree_id=target,
            voter_id=giver,
        )

    progress = honored_progress(db_session, target, season)
    assert (progress.matches, progress.players, progress.valid_matches) == (5, 8, 10)
    assert progress.eligible


@pytest.mark.parametrize("invalid_kind", ["not_finalized", "no_presence"])
def test_invalid_matches_do_not_count(db_session: Session, invalid_kind: str) -> None:
    target, _givers, _matches = seed_honors(
        db_session,
        valid_matches=10,
        honored_matches=4,
        players=6,
    )
    poison = [make_user(db_session, available=False) for _ in range(2)]

    if invalid_kind == "not_finalized":
        invalid = add_match(
            db_session,
            [target, *poison],
            state="RESULT_PENDING",
        )
    else:
        invalid = add_match(
            db_session,
            [target, *poison],
            absent={target},
        )
    for giver in poison:
        add_honor(db_session, invalid, honoree_id=target, voter_id=giver)

    progress = honored_progress(db_session, target, current_season(db_session))
    assert (progress.matches, progress.players, progress.valid_matches) == (4, 6, 10)
    assert not progress.eligible
    assert award_honored_badge(db_session, user_id=target, now=NOW) is None


def test_honors_from_another_season_do_not_count(db_session: Session) -> None:
    season = current_season(db_session)
    target = make_user(db_session, available=False)
    old_givers = [make_user(db_session, available=False) for _ in range(8)]
    old_moment = season.starts_at - timedelta(days=2)

    for index in range(5):
        old_match = add_match(
            db_session,
            [target, old_givers[index], old_givers[(index + 1) % 8]],
            finalized_at=old_moment,
        )
        add_honor(db_session, old_match, honoree_id=target, voter_id=old_givers[index])
        add_honor(
            db_session,
            old_match,
            honoree_id=target,
            voter_id=old_givers[(index + 1) % 8],
        )

    for _ in range(10):
        add_match(db_session, [target, make_user(db_session, available=False)])

    progress = honored_progress(db_session, target, season)
    assert (progress.matches, progress.players, progress.valid_matches) == (0, 0, 10)
    assert award_honored_badge(db_session, user_id=target, now=NOW) is None


def test_without_active_season_does_not_award(db_session: Session) -> None:
    season = current_season(db_session)
    target, _, _ = seed_honors(
        db_session,
        valid_matches=10,
        honored_matches=5,
        players=8,
    )
    season.status = "closed"
    db_session.flush()

    assert award_honored_badge(db_session, user_id=target, now=NOW) is None
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(Badge)
            .where(Badge.code == f"honored_{season.code.lower().replace('-', '_')}")
        )
        == 0
    )


class _NoBadgeResult:
    def first(self) -> None:
        return None


def test_ensure_badge_survives_concurrent_creation(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Corrida entre select e insert: a segunda transação reusa o badge vencedor."""

    season = current_season(db_session)
    winner = honored_badge(db_session, season)
    db_session.flush()

    original_scalars = Session.scalars
    first_call = {"pending": True}

    def racing_scalars(self, statement, *args, **kwargs):  # type: ignore[no-untyped-def]
        if self is db_session and first_call["pending"]:
            first_call["pending"] = False
            return _NoBadgeResult()
        return original_scalars(self, statement, *args, **kwargs)

    monkeypatch.setattr(Session, "scalars", racing_scalars)

    same = honored_badge(db_session, season)
    assert same.id == winner.id
    assert (
        db_session.scalar(select(func.count()).select_from(Badge).where(Badge.code == winner.code))
        == 1
    )


def test_submission_awards_once_and_profile_lists_badge(
    api: TestClient,
    db_session: Session,
) -> None:
    season = current_season(db_session)
    target = make_user(db_session, available=False)
    givers = [make_user(db_session, available=False) for _ in range(8)]

    # 5 partidas com honras de 7 jogadores distintos; a 5ª recebe o 8º no envio.
    assignments = [
        [givers[0], givers[5]],
        [givers[1], givers[6]],
        [givers[2]],
        [givers[3]],
        [givers[4]],
    ]
    matches: list[Match] = []
    for assigned in assignments:
        match = add_match(db_session, [target, *assigned])
        for giver in assigned:
            add_honor(db_session, match, honoree_id=target, voter_id=giver)
        matches.append(match)

    for _ in range(5):
        add_match(db_session, [target, make_user(db_session, available=False)])

    progress = honored_progress(db_session, target, season)
    assert (progress.matches, progress.players, progress.valid_matches) == (5, 7, 10)
    assert not progress.eligible
    assert award_honored_badge(db_session, user_id=target, now=NOW) is None

    eighth = givers[7]
    db_session.add(
        MatchParticipant(
            match_id=matches[4].id,
            user_id=eighth,
            team=2,
            level="intermediate",
            status="checked_in",
            confirmed_at=NOW,
            checked_in_at=NOW,
        )
    )
    db_session.flush()
    sent = MatchHonorService(db_session).submit(
        matches[4].id,
        eighth,
        [target],
        now=NOW + timedelta(minutes=1),
    )
    assert sent.submitted is True

    badge = db_session.scalar(
        select(Badge).where(Badge.code == f"honored_{season.code.lower().replace('-', '_')}")
    )
    assert badge is not None
    assert badge.name == "O Honrado"
    assert badge.kind == "season"
    assert badge.season_id == season.id
    assert badge.artwork_ref == "insignias/o-honrado"

    count = db_session.scalar(
        select(func.count()).select_from(PlayerBadge).where(PlayerBadge.user_id == target)
    )
    assert count == 1

    # Uma nova honra elegível reavalia o critério sem duplicar a insígnia.
    sixth = add_match(db_session, [target, eighth])
    replay = MatchHonorService(db_session).submit(
        sixth.id,
        eighth,
        [target],
        now=NOW + timedelta(minutes=2),
    )
    assert replay.submitted is True
    count = db_session.scalar(
        select(func.count()).select_from(PlayerBadge).where(PlayerBadge.user_id == target)
    )
    assert count == 1

    token = make_token(db_session, target)
    listed = api.get("/api/v1/me/progress/badges", headers=bearer(token))
    assert listed.status_code == 200, listed.text
    badges = listed.json()["badges"]
    honored = [item for item in badges if item["code"] == badge.code]
    assert len(honored) == 1
    assert honored[0]["name"] == "O Honrado"
    assert honored[0]["kind"] == "season"
