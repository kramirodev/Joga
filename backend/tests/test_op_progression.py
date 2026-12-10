"""Colocação e fórmula de OP (ADR 0092, Q-67 fase B)."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.progression import (
    delta_for,
    gain_for,
    mmr_ordinal,
    ordinal_for_elo,
)
from app.modules.op.service import OpNotApplicable, OpService
from app.modules.profile.models import SportFormat
from app.modules.ratings.models import RatingEvent
from app.modules.ratings.service import RatingNotApplicable, RatingService
from app.modules.season.models import Season
from tests.helpers_results import END, START, make_format, make_user

AT = END + timedelta(minutes=2)


def active_season_id(session: Session) -> uuid.UUID:
    season = session.scalars(select(Season).where(Season.status == "active")).first()
    assert season is not None
    return season.id


def add_ranked_match(
    session: Session,
    users: Sequence[uuid.UUID],
    sport_format: SportFormat,
    *,
    mode: str = "ranked",
    state: str = "FINALIZED",
    result: str = "TEAM_1",
    checked_in: bool = True,
) -> Match:
    """Partida de lobby de matchmaking com os mesmos usuários entre chamadas."""
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode=mode,
        status="scheduled",
        court_preference="ANY",
        scheduled_start_at=START,
        scheduled_end_at=END,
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
        scheduled_start_at=START,
        scheduled_end_at=END,
        confirmation_deadline=START - timedelta(hours=24),
        check_in_opens_at=START - timedelta(hours=1),
        check_in_deadline=START - timedelta(minutes=30),
        substitution_deadline=START - timedelta(minutes=15),
        final_result=result if state == "FINALIZED" else None,
        finalized_at=END if state == "FINALIZED" else None,
    )
    session.add(match)
    session.flush()

    team_split = len(users) // 2
    for index, user_id in enumerate(users):
        session.add(
            MatchParticipant(
                match_id=match.id,
                user_id=user_id,
                team=1 if index < team_split else 2,
                level="intermediate",
                status="checked_in" if checked_in else "confirmed",
                confirmed_at=START - timedelta(hours=2),
                checked_in_at=START - timedelta(minutes=10) if checked_in else None,
            )
        )
    session.flush()
    return match


def play(session: Session, match: Match) -> tuple[int, int]:
    """Aplica MMR e OP na mesma transação, como a fase D fará."""
    RatingService(session).apply_match(match.id, now=AT)
    result = OpService(session).apply_match(match.id, now=AT)
    return result.applied, int(result.already_applied)


def state_for(session: Session, user_id: uuid.UUID, format_id: uuid.UUID) -> PlayerSeasonOp | None:
    return session.get(PlayerSeasonOp, (user_id, format_id, active_season_id(session)))


def events_for(session: Session, match_id: uuid.UUID) -> list[OpEvent]:
    return list(session.scalars(select(OpEvent).where(OpEvent.match_id == match_id)))


def add_placed_state(
    session: Session,
    user_id: uuid.UUID,
    format_id: uuid.UUID,
    *,
    op: int,
    elo: str = "INICIADO",
    subdivision: int = 4,
) -> PlayerSeasonOp:
    state = PlayerSeasonOp(
        user_id=user_id,
        format_id=format_id,
        season_id=active_season_id(session),
        elo=elo,
        subdivision=subdivision,
        op=op,
        placement_matches=5,
        placed_at=AT - timedelta(days=1),
    )
    session.add(state)
    session.flush()
    return state


# -- fórmula pura ---------------------------------------------------------


def test_gain_is_linear_between_30_and_50() -> None:
    assert gain_for(0.5) == 40
    assert gain_for(0.2) == 46
    assert gain_for(0.8) == 34
    assert gain_for(0.0) == 50
    assert gain_for(1.0) == 30
    # Fora da faixa 0..1 a probabilidade é limitada antes do cálculo.
    assert gain_for(-0.5) == 50
    assert gain_for(1.5) == 30


def test_convergence_adds_to_gain_and_offsets_loss() -> None:
    # MMR 1650 equivale a Coroado III (ordinal 13); visível Iniciado IV (0).
    win = delta_for(
        expected=0.5,
        result="WIN",
        mmr=1650,
        elo="INICIADO",
        subdivision=4,
    )
    loss = delta_for(
        expected=0.5,
        result="LOSS",
        mmr=1650,
        elo="INICIADO",
        subdivision=4,
    )
    assert win.gain == 40
    assert win.convergence == 6
    assert win.delta == 46
    assert loss.convergence == 6
    assert loss.delta == -34


def test_delta_is_capped_at_55() -> None:
    outcome = delta_for(
        expected=0.0,
        result="WIN",
        mmr=1650,
        elo="INICIADO",
        subdivision=4,
    )
    assert outcome.gain == 50
    assert outcome.convergence == 6
    assert outcome.delta == 55

    loss = delta_for(
        expected=0.0,
        result="LOSS",
        mmr=900,
        elo="COROADO",
        subdivision=1,
    )
    assert loss.gain == 50
    assert loss.convergence == -6
    assert loss.delta == -55


def test_draw_is_always_zero() -> None:
    outcome = delta_for(
        expected=0.1,
        result="DRAW",
        mmr=1900,
        elo="INICIADO",
        subdivision=4,
    )
    assert outcome.delta == 0
    assert outcome.gain == 0
    assert outcome.convergence == 0


def test_legend_and_placement_have_no_convergence() -> None:
    legend = delta_for(
        expected=0.5,
        result="WIN",
        mmr=1200,
        elo="LENDA",
        subdivision=None,
    )
    placement = delta_for(
        expected=0.5,
        result="WIN",
        mmr=1650,
        elo=None,
        subdivision=None,
    )
    assert legend.convergence == 0
    assert legend.delta == 40
    assert placement.convergence == 0
    assert placement.delta == 40


def test_ordinals_follow_iv_to_i_then_next_elo() -> None:
    assert ordinal_for_elo("INICIADO", 4) == 0
    assert ordinal_for_elo("INICIADO", 1) == 3
    assert ordinal_for_elo("COMPETIDOR", 4) == 4
    assert ordinal_for_elo("COROADO", 1) == 15
    assert ordinal_for_elo("LENDA", None) == 16

    assert mmr_ordinal(1500) == 10  # Campeão II
    assert mmr_ordinal(1200) == 4  # Competidor IV
    assert mmr_ordinal(1199) == 3  # Iniciado I
    assert mmr_ordinal(900) == 0  # piso nominal Iniciado IV
    assert mmr_ordinal(1800) == 16  # Lenda


# -- colocação ------------------------------------------------------------


def test_five_ranked_matches_complete_placement_at_iniciado_iv(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]

    for index in range(4):
        match = add_ranked_match(db_session, users, sport_format)
        applied, already = play(db_session, match)
        assert (applied, already) == (2, 0)
        state = state_for(db_session, users[0], sport_format.id)
        assert state is not None
        assert state.elo is None
        assert state.subdivision is None
        assert state.op == 0
        assert state.placement_matches == index + 1
        assert state.placed_at is None
        assert all(event.delta == 0 for event in events_for(db_session, match.id))
        assert all(event.event_type == "placement" for event in events_for(db_session, match.id))

    final_match = add_ranked_match(db_session, users, sport_format)
    play(db_session, final_match)

    placed = state_for(db_session, users[0], sport_format.id)
    assert placed is not None
    assert placed.placement_matches == 5
    assert placed.elo == "INICIADO"
    assert placed.subdivision == 4
    assert placed.op == 0
    assert placed.placed_at == AT

    # A colocação não reaplica promoção/queda: todos os eventos valem 0.
    assert all(event.delta == 0 for event in events_for(db_session, final_match.id))


def test_ranked_match_after_placement_applies_formula(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    for _ in range(5):
        play(db_session, add_ranked_match(db_session, users, sport_format))

    winner, loser = users
    match = add_ranked_match(db_session, users, sport_format, result="TEAM_1")
    play(db_session, match)

    winner_rating = db_session.scalar(
        select(RatingEvent).where(
            RatingEvent.match_id == match.id,
            RatingEvent.user_id == winner,
        )
    )
    winner_event = db_session.scalar(
        select(OpEvent).where(OpEvent.match_id == match.id, OpEvent.user_id == winner)
    )
    loser_event = db_session.scalar(
        select(OpEvent).where(OpEvent.match_id == match.id, OpEvent.user_id == loser)
    )
    assert winner_rating is not None
    assert winner_event is not None
    assert loser_event is not None

    expected = delta_for(
        expected=winner_rating.expected_score,
        result=winner_rating.result,
        mmr=winner_rating.rating_before,
        elo="INICIADO",
        subdivision=4,
    )
    assert winner_event.event_type == "ranked_match"
    assert winner_event.delta == expected.delta
    assert winner_event.op_after == expected.delta
    assert winner_event.expected is not None
    assert winner_event.mmr_before is not None

    # Derrota com piso em Iniciado IV: nunca exibe OP negativo.
    assert loser_event.delta <= 0
    assert loser_event.op_after == 0
    loser_state = state_for(db_session, loser, sport_format.id)
    assert loser_state is not None
    assert loser_state.op == 0


def test_placed_loss_consumes_op_and_never_goes_below_zero(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    state = add_placed_state(db_session, users[0], sport_format.id, op=10)

    match = add_ranked_match(db_session, users, sport_format, result="TEAM_2")
    play(db_session, match)

    event = db_session.scalar(
        select(OpEvent).where(
            OpEvent.match_id == match.id,
            OpEvent.user_id == users[0],
        )
    )
    assert event is not None
    assert event.delta < 0
    assert event.op_after == 0
    db_session.refresh(state)
    assert state.op == 0


def test_draw_keeps_op_unchanged(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    state = add_placed_state(db_session, users[0], sport_format.id, op=30)

    match = add_ranked_match(db_session, users, sport_format, result="DRAW")
    play(db_session, match)

    events = events_for(db_session, match.id)
    assert len(events) == 2
    by_user = {event.user_id: event for event in events}
    assert all(event.delta == 0 for event in events)
    assert by_user[users[0]].op_after == 30
    assert by_user[users[1]].op_after == 0
    db_session.refresh(state)
    assert state.op == 30


# -- idempotência e casos negativos ---------------------------------------


def test_reapplying_same_match_does_not_duplicate_op(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    match = add_ranked_match(db_session, users, sport_format)

    RatingService(db_session).apply_match(match.id, now=AT)
    first = OpService(db_session).apply_match(match.id, now=AT)
    second = OpService(db_session).apply_match(match.id, now=AT)

    assert first.applied == 2
    assert first.already_applied is False
    assert second.applied == 0
    assert second.already_applied is True

    count = db_session.scalar(
        select(func.count()).select_from(OpEvent).where(OpEvent.match_id == match.id)
    )
    assert count == 2
    state = state_for(db_session, users[0], sport_format.id)
    assert state is not None
    assert state.placement_matches == 1


def test_casual_match_does_not_generate_op(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    match = add_ranked_match(db_session, users, sport_format, mode="casual")

    with pytest.raises(OpNotApplicable):
        OpService(db_session).apply_match(match.id, now=AT)

    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0


@pytest.mark.parametrize("state", ["CANCELLED", "VOIDED", "DISPUTED", "RESULT_PENDING"])
def test_match_without_finalized_state_does_not_generate_op(
    db_session: Session,
    state: str,
) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    match = add_ranked_match(db_session, users, sport_format, state=state)

    with pytest.raises(OpNotApplicable):
        OpService(db_session).apply_match(match.id, now=AT)

    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0


def test_match_without_presence_does_not_generate_op(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    match = add_ranked_match(db_session, users, sport_format, checked_in=False)

    with pytest.raises(RatingNotApplicable):
        RatingService(db_session).apply_match(match.id, now=AT)
    with pytest.raises(OpNotApplicable):
        OpService(db_session).apply_match(match.id, now=AT)

    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0
    assert db_session.scalar(select(func.count()).select_from(PlayerSeasonOp)) == 0


def test_match_without_mmr_application_does_not_generate_op(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    match = add_ranked_match(db_session, users, sport_format)

    with pytest.raises(OpNotApplicable):
        OpService(db_session).apply_match(match.id, now=AT)

    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0


def test_unknown_match_is_rejected(db_session: Session) -> None:
    from app.modules.matches.service import MatchNotFound

    with pytest.raises(MatchNotFound):
        OpService(db_session).apply_match(uuid.uuid4(), now=AT)


def test_state_defaults_are_placement(db_session: Session) -> None:
    user_id = make_user(db_session)
    _, sport_format = make_format(db_session, team_size=1)
    state = PlayerSeasonOp(
        user_id=user_id,
        format_id=sport_format.id,
        season_id=active_season_id(db_session),
        elo=None,
        subdivision=None,
    )
    db_session.add(state)
    db_session.commit()
    db_session.expire_all()

    loaded = db_session.get(PlayerSeasonOp, (user_id, sport_format.id, state.season_id))
    assert loaded is not None
    assert loaded.placement_matches == 0
    assert loaded.placed_at is None
    assert loaded.lenda is False


def test_op_event_defaults_to_ranked_match(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    match = add_ranked_match(db_session, users, sport_format)
    event = OpEvent(
        user_id=users[0],
        format_id=sport_format.id,
        season_id=active_season_id(db_session),
        match_id=match.id,
        delta=0,
        op_after=0,
    )
    db_session.add(event)
    db_session.commit()
    db_session.expire_all()

    loaded = db_session.get(OpEvent, event.id)
    assert loaded is not None
    assert loaded.event_type == "ranked_match"


def test_placement_count_is_per_format(db_session: Session) -> None:
    """A contagem de colocação do OP é por temporada e modalidade."""
    user_id = make_user(db_session)
    _, first_format = make_format(db_session, sport_slug="futebol", team_size=1)
    _, second_format = make_format(db_session, sport_slug="basquete", team_size=1)
    season_id = active_season_id(db_session)

    for sport_format in (first_format, second_format):
        match = add_ranked_match(db_session, [user_id, make_user(db_session)], sport_format)
        play(db_session, match)

    for sport_format in (first_format, second_format):
        state = db_session.get(PlayerSeasonOp, (user_id, sport_format.id, season_id))
        assert state is not None
        assert state.placement_matches == 1
