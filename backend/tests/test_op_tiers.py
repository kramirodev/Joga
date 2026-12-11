"""Carry, Lenda e reset trimestral de OP (ADR 0092, Q-67 fase C)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.progression import (
    LENDA_MIN_OP,
    LegendCandidate,
    apply_carry,
    mmr_after_reset,
    select_legend_members,
)
from app.modules.op.service import OpService
from app.modules.ratings.models import RatingAccount
from app.modules.season.models import Season
from app.modules.season.service import close_expired_season
from tests.helpers_results import make_format, make_user
from tests.test_op_progression import (
    AT,
    active_season_id,
    add_placed_state,
    add_ranked_match,
    play,
    state_for,
)

RESET_AT = datetime(2027, 1, 1, 0, 5, tzinfo=UTC)


def add_rating_account(
    session: Session,
    user_id: uuid.UUID,
    format_id: uuid.UUID,
    rating: float,
    *,
    rating_deviation: float = 50.0,
    volatility: float = 0.06,
) -> RatingAccount:
    account = RatingAccount(
        user_id=user_id,
        format_id=format_id,
        rating=rating,
        rating_deviation=rating_deviation,
        volatility=volatility,
        matches_played=0,
    )
    session.add(account)
    session.flush()
    return account


def add_lenda_state(
    session: Session,
    user_id: uuid.UUID,
    format_id: uuid.UUID,
    *,
    op: int,
) -> PlayerSeasonOp:
    state = PlayerSeasonOp(
        user_id=user_id,
        format_id=format_id,
        season_id=active_season_id(session),
        elo="LENDA",
        subdivision=None,
        op=op,
        lenda=True,
        placement_matches=5,
        placed_at=AT - timedelta(days=1),
        legend_joined_at=AT - timedelta(days=2),
    )
    session.add(state)
    session.flush()
    return state


def match_events(
    session: Session,
    match_id: uuid.UUID,
    *,
    event_type: str,
    user_id: uuid.UUID | None = None,
) -> list[OpEvent]:
    statement = select(OpEvent).where(
        OpEvent.match_id == match_id,
        OpEvent.event_type == event_type,
    )
    if user_id is not None:
        statement = statement.where(OpEvent.user_id == user_id)
    return list(session.scalars(statement))


# -- carry puro -----------------------------------------------------------


def test_carry_promotes_and_demotes_with_excess() -> None:
    promoted = apply_carry(elo="COMPETIDOR", subdivision=3, op=90, delta=40)
    assert (promoted.elo, promoted.subdivision, promoted.op) == ("COMPETIDOR", 2, 30)

    demoted = apply_carry(elo="COMPETIDOR", subdivision=2, op=10, delta=-40)
    assert (demoted.elo, demoted.subdivision, demoted.op) == ("COMPETIDOR", 3, 70)


def test_carry_crosses_elo_boundary() -> None:
    promoted = apply_carry(elo="INICIADO", subdivision=1, op=90, delta=40)
    assert (promoted.elo, promoted.subdivision, promoted.op) == ("COMPETIDOR", 4, 30)

    demoted = apply_carry(elo="COMPETIDOR", subdivision=4, op=10, delta=-40)
    assert (demoted.elo, demoted.subdivision, demoted.op) == ("INICIADO", 1, 70)


def test_carry_floor_is_iniciado_iv_zero() -> None:
    result = apply_carry(elo="INICIADO", subdivision=4, op=0, delta=-40)
    assert (result.elo, result.subdivision, result.op) == ("INICIADO", 4, 0)


def test_carry_does_not_promote_coroado_i_to_lenda() -> None:
    result = apply_carry(elo="COROADO", subdivision=1, op=95, delta=40)
    assert (result.elo, result.subdivision, result.op) == ("COROADO", 1, 135)


def test_carry_handles_multiple_steps() -> None:
    result = apply_carry(elo="INICIADO", subdivision=4, op=0, delta=250)
    assert (result.elo, result.subdivision, result.op) == ("INICIADO", 2, 50)


def test_carry_in_lenda_changes_only_op() -> None:
    won = apply_carry(elo="LENDA", subdivision=None, op=50, delta=40)
    lost = apply_carry(elo="LENDA", subdivision=None, op=20, delta=-40)
    assert (won.elo, won.subdivision, won.op) == ("LENDA", None, 90)
    assert (lost.elo, lost.subdivision, lost.op) == ("LENDA", None, 0)


def test_mmr_reset_regresses_towards_1500() -> None:
    assert mmr_after_reset(1500) == 1500
    assert mmr_after_reset(2000) == 1875
    assert mmr_after_reset(1000) == 1125


# -- ordenação da Lenda ---------------------------------------------------


def test_legend_tiebreak_uses_mmr_then_wins_then_arrival_then_user_id() -> None:
    first = uuid.UUID(int=1)
    second = uuid.UUID(int=2)

    by_mmr = select_legend_members(
        [
            LegendCandidate(user_id=first, op=100, mmr=1500),
            LegendCandidate(user_id=second, op=100, mmr=1600),
        ],
        slots=1,
    )
    assert by_mmr == {second}

    by_wins = select_legend_members(
        [
            LegendCandidate(user_id=first, op=100, mmr=1500, wins=2),
            LegendCandidate(user_id=second, op=100, mmr=1500, wins=3),
        ],
        slots=1,
    )
    assert by_wins == {second}

    earlier = AT - timedelta(days=3)
    later = AT - timedelta(days=1)
    by_arrival = select_legend_members(
        [
            LegendCandidate(user_id=first, op=100, mmr=1500, wins=1, arrived_at=later),
            LegendCandidate(user_id=second, op=100, mmr=1500, wins=1, arrived_at=earlier),
        ],
        slots=1,
    )
    assert by_arrival == {second}

    by_id = select_legend_members(
        [
            LegendCandidate(user_id=second, op=100, mmr=1500, wins=1),
            LegendCandidate(user_id=first, op=100, mmr=1500, wins=1),
        ],
        slots=1,
    )
    assert by_id == {first}


def test_legend_keeps_only_fifty_candidates() -> None:
    candidates = [
        LegendCandidate(user_id=uuid.UUID(int=index + 1), op=1000 - index) for index in range(51)
    ]
    members = select_legend_members(candidates)
    assert len(members) == 50
    assert candidates[-1].user_id not in members


# -- carry pela partida ---------------------------------------------------


def test_ranked_win_promotes_with_carry(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    add_rating_account(db_session, users[0], sport_format.id, 1250)
    add_rating_account(db_session, users[1], sport_format.id, 1250)
    add_placed_state(
        db_session,
        users[0],
        sport_format.id,
        op=90,
        elo="COMPETIDOR",
        subdivision=3,
    )

    match = add_ranked_match(db_session, users, sport_format, result="TEAM_1")
    play(db_session, match)

    state = state_for(db_session, users[0], sport_format.id)
    assert state is not None
    assert (state.elo, state.subdivision, state.op) == ("COMPETIDOR", 2, 30)

    event = match_events(db_session, match.id, event_type="ranked_match", user_id=users[0])[0]
    assert event.delta == 40
    assert event.op_before == 90
    assert event.op_after == 30
    assert (event.elo_before, event.subdivision_before) == ("COMPETIDOR", 3)
    assert (event.elo_after, event.subdivision_after) == ("COMPETIDOR", 2)
    assert event.convergence == 0


def test_ranked_loss_demotes_with_carry(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    add_rating_account(db_session, users[0], sport_format.id, 1300)
    add_rating_account(db_session, users[1], sport_format.id, 1300)
    add_placed_state(
        db_session,
        users[0],
        sport_format.id,
        op=10,
        elo="COMPETIDOR",
        subdivision=2,
    )

    match = add_ranked_match(db_session, users, sport_format, result="TEAM_2")
    play(db_session, match)

    state = state_for(db_session, users[0], sport_format.id)
    assert state is not None
    assert (state.elo, state.subdivision, state.op) == ("COMPETIDOR", 3, 70)
    event = match_events(db_session, match.id, event_type="ranked_match", user_id=users[0])[0]
    assert event.delta == -40
    assert event.op_before == 10
    assert event.op_after == 70


def test_ranked_loss_at_floor_never_goes_negative(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    add_rating_account(db_session, users[0], sport_format.id, 1250)
    add_rating_account(db_session, users[1], sport_format.id, 1250)
    add_placed_state(db_session, users[0], sport_format.id, op=0)

    match = add_ranked_match(db_session, users, sport_format, result="TEAM_2")
    play(db_session, match)

    state = state_for(db_session, users[0], sport_format.id)
    assert state is not None
    assert (state.elo, state.subdivision, state.op) == ("INICIADO", 4, 0)
    event = match_events(db_session, match.id, event_type="ranked_match", user_id=users[0])[0]
    assert event.delta == -34
    assert event.op_after == 0


def test_coroado_i_keeps_overflow_and_does_not_take_the_51st_slot(
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    for _ in range(50):
        add_lenda_state(db_session, make_user(db_session), sport_format.id, op=200)

    candidate = make_user(db_session)
    opponent = make_user(db_session)
    add_rating_account(db_session, candidate, sport_format.id, 1750)
    add_rating_account(db_session, opponent, sport_format.id, 1750)
    add_placed_state(
        db_session,
        candidate,
        sport_format.id,
        op=95,
        elo="COROADO",
        subdivision=1,
    )

    match = add_ranked_match(db_session, [candidate, opponent], sport_format, result="TEAM_1")
    play(db_session, match)

    state = state_for(db_session, candidate, sport_format.id)
    assert state is not None
    assert (state.elo, state.subdivision, state.op) == ("COROADO", 1, 135)
    assert state.lenda is False
    assert not match_events(db_session, match.id, event_type="legend_enter")
    assert not match_events(db_session, match.id, event_type="legend_exit")
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(PlayerSeasonOp)
            .where(
                PlayerSeasonOp.format_id == sport_format.id,
                PlayerSeasonOp.lenda.is_(True),
            )
        )
        == 50
    )


def test_legend_entry_pushes_the_last_member_out_keeping_points(
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    members = [
        add_lenda_state(db_session, make_user(db_session), sport_format.id, op=100)
        for _ in range(50)
    ]
    expected_exit = max(members, key=lambda state: str(state.user_id))

    candidate = make_user(db_session)
    opponent = make_user(db_session)
    add_rating_account(db_session, candidate, sport_format.id, 1750)
    add_rating_account(db_session, opponent, sport_format.id, 1750)
    add_placed_state(
        db_session,
        candidate,
        sport_format.id,
        op=95,
        elo="COROADO",
        subdivision=1,
    )

    match = add_ranked_match(db_session, [candidate, opponent], sport_format, result="TEAM_1")
    play(db_session, match)

    entered = state_for(db_session, candidate, sport_format.id)
    assert entered is not None
    assert (entered.elo, entered.subdivision, entered.op) == ("LENDA", None, 135)
    assert entered.lenda is True
    assert entered.legend_joined_at is not None
    assert ensure_utc(entered.legend_joined_at) == AT

    exited = state_for(db_session, expected_exit.user_id, sport_format.id)
    assert exited is not None
    assert (exited.elo, exited.subdivision, exited.op) == ("COROADO", 1, 100)
    assert exited.lenda is False

    enters = match_events(db_session, match.id, event_type="legend_enter", user_id=candidate)
    assert len(enters) == 1
    assert enters[0].delta == 0
    assert enters[0].op_after == 135
    assert enters[0].in_legend_after is True
    assert (enters[0].elo_before, enters[0].elo_after) == ("COROADO", "LENDA")

    exits = match_events(
        db_session,
        match.id,
        event_type="legend_exit",
        user_id=expected_exit.user_id,
    )
    assert len(exits) == 1
    assert exits[0].delta == 0
    assert exits[0].op_after == 100
    assert exits[0].in_legend_after is False

    snapshot = OpService(db_session).read(candidate, sport_format.id, now=AT)
    assert snapshot.in_legend is True
    assert snapshot.elo == "LENDA"
    assert snapshot.op == 135

    events_before = db_session.scalar(
        select(func.count()).select_from(OpEvent).where(OpEvent.match_id == match.id)
    )
    reapplied = OpService(db_session).apply_match(match.id, now=AT)
    assert reapplied.applied == 0
    assert reapplied.already_applied is True
    assert (
        db_session.scalar(
            select(func.count()).select_from(OpEvent).where(OpEvent.match_id == match.id)
        )
        == events_before
    )


def test_legend_exit_by_own_op_drop_keeps_points(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    member = make_user(db_session)
    opponent = make_user(db_session)
    add_rating_account(db_session, member, sport_format.id, 1750)
    add_rating_account(db_session, opponent, sport_format.id, 1750)
    add_lenda_state(db_session, member, sport_format.id, op=110)

    match = add_ranked_match(db_session, [member, opponent], sport_format, result="TEAM_2")
    play(db_session, match)

    state = state_for(db_session, member, sport_format.id)
    assert state is not None
    assert (state.elo, state.subdivision, state.op) == ("COROADO", 1, 70)
    assert state.lenda is False

    exits = match_events(db_session, match.id, event_type="legend_exit", user_id=member)
    assert len(exits) == 1
    assert exits[0].delta == 0
    assert exits[0].op_before == 70
    assert exits[0].op_after == 70
    assert exits[0].in_legend_after is False
    assert OpService(db_session).read(member, sport_format.id, now=AT).in_legend is False


def test_lenda_min_op_is_required_for_a_free_slot(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    candidate = make_user(db_session)
    opponent = make_user(db_session)
    add_rating_account(db_session, candidate, sport_format.id, 1750)
    add_rating_account(db_session, opponent, sport_format.id, 1750)
    # 99 OP em Coroado I: abaixo do mínimo, mesmo com 50 vagas livres.
    add_placed_state(
        db_session,
        candidate,
        sport_format.id,
        op=99,
        elo="COROADO",
        subdivision=1,
    )

    match = add_ranked_match(db_session, [candidate, opponent], sport_format, result="TEAM_2")
    play(db_session, match)

    state = state_for(db_session, candidate, sport_format.id)
    assert state is not None
    assert state.elo == "COROADO"
    assert state.lenda is False
    assert state.op < LENDA_MIN_OP
    assert not match_events(db_session, match.id, event_type="legend_enter")


# -- reset trimestral -----------------------------------------------------


def test_season_reset_regresses_mmr_and_zeroes_new_season_op(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session) for _ in range(3)]
    first = add_rating_account(
        db_session,
        users[0],
        sport_format.id,
        2000,
        rating_deviation=55,
        volatility=0.05,
    )
    second = add_rating_account(
        db_session,
        users[1],
        sport_format.id,
        1000,
        rating_deviation=65,
        volatility=0.07,
    )
    third = add_rating_account(
        db_session,
        users[2],
        sport_format.id,
        1500,
        rating_deviation=350,
        volatility=0.06,
    )

    add_placed_state(db_session, users[0], sport_format.id, op=90)
    add_lenda_state(db_session, users[1], sport_format.id, op=150)
    closed = db_session.get(Season, active_season_id(db_session))
    assert closed is not None
    events_before = db_session.scalar(select(func.count()).select_from(OpEvent))

    following = close_expired_season(db_session, now=RESET_AT)
    assert following is not None
    # O fechamento já executa o reset (fase D); repetir não duplica nada.
    result = OpService(db_session).reset_season(
        previous_season_id=closed.id,
        season_id=following.id,
        now=RESET_AT + timedelta(minutes=1),
    )
    assert result.players == 3
    assert result.resets == 0
    assert result.states_created == 0
    assert result.already_applied is True

    db_session.refresh(first)
    db_session.refresh(second)
    db_session.refresh(third)
    assert first.rating == pytest.approx(1875)
    assert second.rating == pytest.approx(1125)
    assert third.rating == pytest.approx(1500)
    # RD e volatilidade são preservados.
    assert (first.rating_deviation, first.volatility) == (55, 0.05)
    assert (second.rating_deviation, second.volatility) == (65, 0.07)

    for user_id in users:
        state = db_session.get(PlayerSeasonOp, (user_id, sport_format.id, following.id))
        assert state is not None
        assert state.elo is None
        assert state.subdivision is None
        assert state.op == 0
        assert state.lenda is False
        assert state.placement_matches == 0
        assert state.placed_at is None

    # A temporada anterior permanece intacta como histórico.
    old_first = db_session.get(PlayerSeasonOp, (users[0], sport_format.id, closed.id))
    old_second = db_session.get(PlayerSeasonOp, (users[1], sport_format.id, closed.id))
    assert old_first is not None and old_first.op == 90
    assert old_second is not None and old_second.op == 150 and old_second.lenda is True

    reset_events = list(
        db_session.scalars(
            select(OpEvent)
            .where(
                OpEvent.season_id == following.id,
                OpEvent.event_type == "season_reset",
            )
            .order_by(OpEvent.user_id)
        )
    )
    assert len(reset_events) == 3
    by_user = {event.user_id: event for event in reset_events}
    first_reset = by_user[users[0]]
    assert first_reset.mmr_before == 2000
    assert first_reset.mmr_after is not None
    assert float(first_reset.mmr_after) == pytest.approx(1875)
    assert first_reset.delta == 0
    assert first_reset.op_after == 0
    assert first_reset.match_id is None
    assert first_reset.in_legend_after is False
    assert events_before is not None
    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == events_before + 3


def test_season_reset_is_idempotent(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    user_id = make_user(db_session)
    account = add_rating_account(db_session, user_id, sport_format.id, 2000)
    add_placed_state(db_session, user_id, sport_format.id, op=40)
    closed = db_session.get(Season, active_season_id(db_session))
    assert closed is not None
    following = close_expired_season(db_session, now=RESET_AT)
    assert following is not None

    service = OpService(db_session)
    first = service.reset_season(
        previous_season_id=closed.id,
        season_id=following.id,
        now=RESET_AT,
    )
    second = service.reset_season(
        previous_season_id=closed.id,
        season_id=following.id,
        now=RESET_AT + timedelta(minutes=1),
    )

    assert first.resets == 0
    assert second.resets == 0
    assert first.already_applied is True
    assert second.already_applied is True
    db_session.refresh(account)
    assert account.rating == pytest.approx(1875)
    assert close_expired_season(db_session, now=RESET_AT) is None
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(OpEvent)
            .where(
                OpEvent.user_id == user_id,
                OpEvent.season_id == following.id,
                OpEvent.event_type == "season_reset",
            )
        )
        == 1
    )
