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
    apply_carry,
    delta_for,
    gain_for,
    mmr_ordinal,
    ordinal_for_elo,
    placement_position,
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


@pytest.mark.parametrize(
    ("mmr", "expected"),
    [
        # Piso: abaixo de 1000 MMR a divisão é limitada a Iniciado IV.
        (0, ("INICIADO", 4)),
        (999, ("INICIADO", 4)),
        (1000, ("INICIADO", 4)),
        # Faixa Iniciado: 50 MMR por subdivisão, IV → I.
        (1049, ("INICIADO", 4)),
        (1050, ("INICIADO", 3)),
        (1100, ("INICIADO", 2)),
        (1150, ("INICIADO", 1)),
        (1199, ("INICIADO", 1)),
        # Cortes de elo: o limite inferior pertence à primeira subdivisão (IV).
        (1200, ("COMPETIDOR", 4)),
        (1249, ("COMPETIDOR", 4)),
        (1250, ("COMPETIDOR", 3)),
        (1300, ("COMPETIDOR", 2)),
        (1350, ("COMPETIDOR", 1)),
        (1400, ("CAMPEAO", 4)),
        (1450, ("CAMPEAO", 3)),
        (1500, ("CAMPEAO", 2)),
        (1550, ("CAMPEAO", 1)),
        (1600, ("COROADO", 4)),
        (1649, ("COROADO", 4)),
        # Teto da colocação: de 1650 em diante nunca passa de Coroado III.
        (1650, ("COROADO", 3)),
        (1700, ("COROADO", 3)),
        (1799, ("COROADO", 3)),
        (1800, ("COROADO", 3)),
        (2500, ("COROADO", 3)),
    ],
)
def test_placement_position_maps_mmr_with_floor_and_ceiling(
    mmr: float,
    expected: tuple[str, int],
) -> None:
    assert placement_position(mmr) == expected


def test_placement_position_uses_floor_at_non_integer_boundaries() -> None:
    # O mapping usa piso inteiro (// 50), sem arredondar para cima.
    assert placement_position(1249.99) == ("COMPETIDOR", 4)
    assert placement_position(1250.0) == ("COMPETIDOR", 3)
    assert placement_position(1649.99) == ("COROADO", 4)
    assert placement_position(1650.0) == ("COROADO", 3)


# -- colocação ------------------------------------------------------------


def test_five_ranked_matches_complete_placement_by_mmr(db_session: Session) -> None:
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

    final_rating = db_session.scalar(
        select(RatingEvent).where(
            RatingEvent.match_id == final_match.id,
            RatingEvent.user_id == users[0],
        )
    )
    assert final_rating is not None
    expected_position = placement_position(final_rating.rating_after)
    assert expected_position[0] != "LENDA"

    placed = state_for(db_session, users[0], sport_format.id)
    assert placed is not None
    assert placed.placement_matches == 5
    assert (placed.elo, placed.subdivision) == expected_position
    assert placed.elo is not None
    assert placed.subdivision in (1, 2, 3, 4)
    assert placed.op == 0
    assert placed.placed_at == AT

    # A colocação não reaplica promoção/queda: todos os eventos valem 0.
    assert all(event.delta == 0 for event in events_for(db_session, final_match.id))
    final_event = db_session.scalar(
        select(OpEvent).where(
            OpEvent.match_id == final_match.id,
            OpEvent.user_id == users[0],
        )
    )
    assert final_event is not None
    assert final_event.event_type == "placement"
    assert (final_event.elo_after, final_event.subdivision_after) == expected_position

    # Reexecutar a 5ª partida não duplica evento nem reposiciona o jogador.
    again = OpService(db_session).apply_match(final_match.id, now=AT)
    assert again.applied == 0
    assert again.already_applied is True
    db_session.refresh(placed)
    assert (placed.elo, placed.subdivision) == expected_position
    assert placed.placement_matches == 5
    assert placed.placed_at is not None
    assert len(events_for(db_session, final_match.id)) == 2
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(OpEvent)
            .where(
                OpEvent.match_id == final_match.id,
                OpEvent.user_id == users[0],
                OpEvent.event_type == "placement",
            )
        )
        == 1
    )


@pytest.mark.parametrize(
    ("mmr_after", "expected"),
    [
        (900.0, ("INICIADO", 4)),
        (1249.0, ("COMPETIDOR", 4)),
        (1250.0, ("COMPETIDOR", 3)),
        (1650.0, ("COROADO", 3)),
        (1799.0, ("COROADO", 3)),
        (1800.0, ("COROADO", 3)),
        (1900.0, ("COROADO", 3)),
    ],
)
def test_fifth_placement_maps_rating_after_to_elo(
    db_session: Session,
    mmr_after: float,
    expected: tuple[str, int],
) -> None:
    """A 5ª partida lê o MMR após a partida, não o estado fixo anterior."""

    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    target = users[0]
    db_session.add(
        PlayerSeasonOp(
            user_id=target,
            format_id=sport_format.id,
            season_id=active_season_id(db_session),
            elo=None,
            subdivision=None,
            op=0,
            placement_matches=4,
            placed_at=None,
        )
    )
    db_session.flush()

    match = add_ranked_match(db_session, users, sport_format)
    RatingService(db_session).apply_match(match.id, now=AT)
    rating = db_session.scalar(
        select(RatingEvent).where(
            RatingEvent.match_id == match.id,
            RatingEvent.user_id == target,
        )
    )
    assert rating is not None
    rating.rating_after = mmr_after
    db_session.flush()

    OpService(db_session).apply_match(match.id, now=AT)

    placed = state_for(db_session, target, sport_format.id)
    assert placed is not None
    assert (placed.elo, placed.subdivision) == expected
    assert placed.op == 0
    assert placed.placement_matches == 5
    assert placed.placed_at is not None
    event = db_session.scalar(
        select(OpEvent).where(
            OpEvent.match_id == match.id,
            OpEvent.user_id == target,
        )
    )
    assert event is not None
    assert event.event_type == "placement"
    assert (event.elo_after, event.subdivision_after) == expected
    assert event.mmr_after is not None
    assert float(event.mmr_after) == pytest.approx(mmr_after)


def test_ranked_match_after_placement_applies_formula(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session), make_user(db_session)]
    for _ in range(5):
        play(db_session, add_ranked_match(db_session, users, sport_format))

    placed = state_for(db_session, users[0], sport_format.id)
    assert placed is not None
    assert placed.elo is not None
    assert placed.subdivision is not None

    loser_placed = state_for(db_session, users[1], sport_format.id)
    assert loser_placed is not None
    assert loser_placed.elo is not None
    assert loser_placed.subdivision is not None
    loser_elo = loser_placed.elo
    loser_subdivision = loser_placed.subdivision
    assert loser_placed.op == 0

    winner, loser = users
    match = add_ranked_match(db_session, users, sport_format, result="TEAM_1")
    play(db_session, match)

    winner_rating = db_session.scalar(
        select(RatingEvent).where(
            RatingEvent.match_id == match.id,
            RatingEvent.user_id == winner,
        )
    )
    loser_rating = db_session.scalar(
        select(RatingEvent).where(
            RatingEvent.match_id == match.id,
            RatingEvent.user_id == loser,
        )
    )
    winner_event = db_session.scalar(
        select(OpEvent).where(OpEvent.match_id == match.id, OpEvent.user_id == winner)
    )
    loser_event = db_session.scalar(
        select(OpEvent).where(OpEvent.match_id == match.id, OpEvent.user_id == loser)
    )
    assert winner_rating is not None
    assert loser_rating is not None
    assert winner_event is not None
    assert loser_event is not None

    expected = delta_for(
        expected=winner_rating.expected_score,
        result=winner_rating.result,
        mmr=winner_rating.rating_before,
        elo=placed.elo,
        subdivision=placed.subdivision,
    )
    assert winner_event.event_type == "ranked_match"
    assert winner_event.delta == expected.delta
    assert winner_event.op_after == expected.delta
    assert winner_event.expected is not None
    assert winner_event.mmr_before is not None

    # Derrota: a fórmula é a mesma e o carry nunca deixa OP negativo. Quem está
    # acima de Iniciado IV pode descer um degrau levando o excedente.
    expected_loss = delta_for(
        expected=loser_rating.expected_score,
        result=loser_rating.result,
        mmr=loser_rating.rating_before,
        elo=loser_elo,
        subdivision=loser_subdivision,
    )
    expected_loser_position = apply_carry(
        elo=loser_elo,
        subdivision=loser_subdivision,
        op=0,
        delta=expected_loss.delta,
    )
    assert loser_event.delta == expected_loss.delta
    assert loser_event.delta <= 0
    assert loser_event.op_after == expected_loser_position.op
    assert loser_event.op_after >= 0
    loser_state = state_for(db_session, loser, sport_format.id)
    assert loser_state is not None
    assert (loser_state.elo, loser_state.subdivision) == (
        expected_loser_position.elo,
        expected_loser_position.subdivision,
    )
    assert loser_state.op == expected_loser_position.op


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
