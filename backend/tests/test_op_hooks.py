"""Hooks de OP na finalização e no fechamento da temporada (ADR 0092, fase D)."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc
from app.modules.matches.models import Match
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.service import OpNotApplicable, OpService
from app.modules.ratings.models import RatingAccount, SeasonPlacement
from app.modules.results.service import ResultsService
from app.modules.season.models import Season
from app.modules.season.service import close_expired_season
from tests.helpers_results import END, build_match, make_format, make_user
from tests.test_op_progression import AT, active_season_id, add_placed_state
from tests.test_ratings_api import (
    add_account,
    api_client,
    bearer,
    make_user_with_token,
)

RESET_AT = datetime(2027, 1, 1, 0, 5, tzinfo=UTC)


def finalize_through_results(
    session: Session,
    match: Match,
    users: Sequence[uuid.UUID],
    *,
    outcome: str = "TEAM_1",
) -> None:
    """Finaliza pela apuração normal, como o worker de resultados faz."""
    service = ResultsService(session)
    service.advance(now=END)
    round_row = service.current_round(match.id)
    assert round_row is not None
    for index, user_id in enumerate(users):
        service.submit_report(
            match_id=match.id,
            user_id=user_id,
            round_number=1,
            outcome=outcome,
            idempotency_key=f"op-hook-{match.id}-{index}",
            request_hash=f"hash-{index}",
            now=AT,
        )
    service.advance(now=ensure_utc(round_row.deadline) + timedelta(seconds=1))


def op_events(session: Session, match_id: uuid.UUID) -> list[OpEvent]:
    return list(session.scalars(select(OpEvent).where(OpEvent.match_id == match_id)))


def placed_state(
    session: Session,
    user_id: uuid.UUID,
    format_id: uuid.UUID,
    *,
    op: int = 40,
) -> PlayerSeasonOp:
    return add_placed_state(session, user_id, format_id, op=op)


def test_ranked_finalization_applies_op_once_and_rerun_is_idempotent(
    db_session: Session,
) -> None:
    match, users, _, sport_format = build_match(
        db_session,
        team_size=1,
        mode="ranked",
        checked_in=2,
    )
    states = {user_id: placed_state(db_session, user_id, sport_format.id) for user_id in users}
    initial = {user_id: state.op for user_id, state in states.items()}

    finalize_through_results(db_session, match, users)

    assert match.state == "FINALIZED"
    events = op_events(db_session, match.id)
    assert len(events) == 2
    assert {event.event_type for event in events} == {"ranked_match"}
    assert {event.user_id for event in events} == set(users)
    assert all(event.delta != 0 for event in events)
    after = {
        user_id: db_session.get(
            PlayerSeasonOp,
            (user_id, sport_format.id, active_season_id(db_session)),
        )
        for user_id in users
    }
    assert all(
        state is not None and state.op != initial[user_id] for user_id, state in after.items()
    )

    # Reexecutar a aplicação da mesma partida não duplica evento nem OP.
    snapshot = {user_id: state.op for user_id, state in after.items() if state is not None}
    again = OpService(db_session).apply_match(match.id, now=AT + timedelta(minutes=5))
    assert again.applied == 0
    assert again.already_applied is True
    assert len(op_events(db_session, match.id)) == 2
    for user_id, state in after.items():
        assert state is not None
        assert state.op == snapshot[user_id]


def test_disputed_match_does_not_apply_op_until_resolved(db_session: Session) -> None:
    match, users, _, _ = build_match(
        db_session,
        team_size=5,
        mode="ranked",
        checked_in=10,
    )
    service = ResultsService(db_session)
    service.advance(now=END)
    round_row = service.current_round(match.id)
    assert round_row is not None

    outcomes = ["TEAM_2"] * 4 + ["TEAM_1"] * 3 + ["DRAW"] * 3
    for index, (user_id, outcome) in enumerate(zip(users, outcomes, strict=True)):
        service.submit_report(
            match_id=match.id,
            user_id=user_id,
            round_number=1,
            outcome=outcome,
            idempotency_key=f"dispute-{index}",
            request_hash=f"hash-{index}",
            now=AT,
        )
    service.advance(now=ensure_utc(round_row.deadline) + timedelta(seconds=1))

    assert match.state == "DISPUTED"
    assert op_events(db_session, match.id) == []
    assert db_session.scalar(select(func.count()).select_from(PlayerSeasonOp)) == 0

    # A finalização humana resolve a disputa e aí sim aplica o OP uma vez.
    service.decide(
        match_id=match.id,
        decision="FINALIZE",
        reason="resultado confirmado na revisão",
        operator_id="admin:test",
        outcome="TEAM_2",
        now=AT + timedelta(hours=1),
    )
    assert match.state == "FINALIZED"
    assert len(op_events(db_session, match.id)) == 10


def test_cancelled_match_never_generates_op(db_session: Session) -> None:
    match, users, _, _ = build_match(
        db_session,
        team_size=1,
        mode="ranked",
        checked_in=2,
        state="CANCELLED",
    )

    ResultsService(db_session).advance(now=END)

    assert match.state == "CANCELLED"
    assert op_events(db_session, match.id) == []
    with pytest.raises(OpNotApplicable):
        OpService(db_session).apply_match(match.id, now=AT)
    assert op_events(db_session, match.id) == []
    assert len(users) == 2


def test_season_close_resets_op_and_mmr_without_erasing_history(
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    user_id = make_user(db_session)
    account = RatingAccount(
        user_id=user_id,
        format_id=sport_format.id,
        rating=2000.0,
        rating_deviation=55.0,
        volatility=0.05,
        matches_played=0,
    )
    db_session.add(account)
    db_session.flush()
    placed_state(db_session, user_id, sport_format.id, op=90)
    closed = db_session.get(Season, active_season_id(db_session))
    assert closed is not None
    events_before = int(db_session.scalar(select(func.count()).select_from(OpEvent)) or 0)

    following = close_expired_season(db_session, now=RESET_AT)

    assert following is not None
    assert following.code == "2027-Q1"
    db_session.refresh(account)
    assert account.rating == pytest.approx(1875)
    new_state = db_session.get(PlayerSeasonOp, (user_id, sport_format.id, following.id))
    assert new_state is not None
    assert new_state.op == 0
    assert new_state.placed_at is None
    old_state = db_session.get(PlayerSeasonOp, (user_id, sport_format.id, closed.id))
    assert old_state is not None and old_state.op == 90
    resets = list(
        db_session.scalars(
            select(OpEvent).where(
                OpEvent.season_id == following.id,
                OpEvent.event_type == "season_reset",
            )
        )
    )
    assert len(resets) == 1
    assert int(db_session.scalar(select(func.count()).select_from(OpEvent)) or 0) == (
        events_before + 1
    )

    # Repetir o fechamento não aplica os 25% de novo.
    assert close_expired_season(db_session, now=RESET_AT) is None
    db_session.refresh(account)
    assert account.rating == pytest.approx(1875)
    assert len(resets) == 1


def test_ranking_reads_ladder_and_legend_by_op(client, db_session: Session) -> None:
    api = api_client(client, db_session)
    _, token = make_user_with_token(db_session)
    _, sport_format = make_format(db_session, team_size=1)

    legend_user = make_user(db_session)
    legacy_user = make_user(db_session)
    add_account(db_session, legend_user, sport_format.id, rating=1650, display_name="Lenda")
    add_account(db_session, legacy_user, sport_format.id, rating=1900, display_name="Legado")
    db_session.add(
        PlayerSeasonOp(
            user_id=legend_user,
            format_id=sport_format.id,
            season_id=active_season_id(db_session),
            elo="LENDA",
            subdivision=None,
            op=150,
            lenda=True,
            placement_matches=5,
            placed_at=AT - timedelta(days=1),
            legend_joined_at=AT - timedelta(days=2),
        )
    )
    db_session.commit()

    response = api.get(
        f"/api/v1/rankings?format_id={sport_format.id}",
        headers=bearer(token),
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 2
    first, second = body["entries"]
    assert first["user_id"] == str(legend_user)
    assert first["op"] == 150
    assert first["elo"] == "LENDA"
    assert first["subdivision"] is None
    assert first["in_legend"] is True
    assert first["division"] == "LENDA"
    assert second["user_id"] == str(legacy_user)
    assert second["op"] == 0
    assert second["elo"] is None
    assert second["in_legend"] is False
    # Campo legado preservado e nenhum MMR/RD exposto.
    assert second["division"] == "LENDA"
    assert "rating" not in first
    assert "mmr" not in first
    assert "rating_deviation" not in first

    my_rating = api.get(
        f"/api/v1/ratings/me?format_id={sport_format.id}",
        headers=bearer(token),
    )
    assert my_rating.status_code == 200
    assert my_rating.json()["position"] is None


def test_my_position_follows_op_ranking_when_placed(client, db_session: Session) -> None:
    api = api_client(client, db_session)
    user_id, token = make_user_with_token(db_session)
    _, sport_format = make_format(db_session, team_size=1)
    add_account(db_session, user_id, sport_format.id, rating=1650, display_name="Eu")
    other = make_user(db_session)
    add_account(db_session, other, sport_format.id, rating=1900, display_name="Outro")
    db_session.add(
        PlayerSeasonOp(
            user_id=user_id,
            format_id=sport_format.id,
            season_id=active_season_id(db_session),
            elo="COROADO",
            subdivision=2,
            op=30,
            placement_matches=5,
            placed_at=AT - timedelta(days=1),
        )
    )
    db_session.commit()
    assert db_session.scalar(select(func.count()).select_from(SeasonPlacement)) == 2

    response = api.get(
        f"/api/v1/ratings/me?format_id={sport_format.id}",
        headers=bearer(token),
    )

    assert response.status_code == 200
    body = response.json()
    # O outro jogador não tem estado de OP (degrau -1): fica atrás do Coroado II.
    assert body["position"] == 1
    assert body["elo"] == "COROADO"
    assert body["subdivision"] == 2
    assert body["op"] == 30
    assert "rating" not in body
    assert "mmr" not in body
