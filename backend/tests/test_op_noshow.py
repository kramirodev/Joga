"""No-show em partida ranqueada: derrota de OP uma única vez (ADR 0092 §2.8)."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc
from app.modules.matches.models import Match, MatchParticipant
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.service import OpNotApplicable, OpService
from app.modules.profile.models import SportFormat
from app.modules.results.service import ResultsService
from tests.helpers_results import END, build_match
from tests.test_op_progression import AT, active_season_id, add_placed_state


def build_match_with_absences(
    session: Session,
    *,
    team_size: int = 2,
    mode: str = "ranked",
    absent_teams: tuple[int, ...] = (1, 2),
) -> tuple[Match, list[MatchParticipant], SportFormat]:
    """Partida com um ``no_show`` em cada equipe pedida.

    ``build_match`` com ``checked_in=total`` deixa todos presentes; depois um
    participante de cada equipe escolhida é marcado ausente. As equipes que não
    estão em ``absent_teams`` ficam inteiras presentes, preservando os dois
    lados para o MMR e o resultado.
    """

    match, _, participants, sport_format = build_match(
        session,
        team_size=team_size,
        mode=mode,
        checked_in=team_size * 2,
    )
    absent_indexes = {0 if team == 1 else team_size for team in absent_teams}
    for index, participant in enumerate(participants):
        if index in absent_indexes:
            participant.status = "no_show"
    session.flush()
    return match, participants, sport_format


def present_participants(participants: Sequence[MatchParticipant]) -> list[MatchParticipant]:
    return [participant for participant in participants if participant.status == "checked_in"]


def finalize_through_results(
    session: Session,
    match: Match,
    users: Sequence[uuid.UUID],
    *,
    outcome: str = "TEAM_1",
) -> None:
    """Finaliza pela apuração normal, exercitando o hook da fase D."""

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
            idempotency_key=f"noshow-{match.id}-{index}",
            request_hash=f"hash-{index}",
            now=AT,
        )
    service.advance(now=ensure_utc(round_row.deadline) + timedelta(seconds=1))


def op_events(session: Session, match_id: uuid.UUID) -> list[OpEvent]:
    return list(session.scalars(select(OpEvent).where(OpEvent.match_id == match_id)))


def state_for(
    session: Session,
    user_id: uuid.UUID,
    format_id: uuid.UUID,
) -> PlayerSeasonOp | None:
    return session.get(PlayerSeasonOp, (user_id, format_id, active_season_id(session)))


def test_no_show_in_ranked_match_is_a_single_loss(db_session: Session) -> None:
    match, participants, sport_format = build_match_with_absences(db_session)
    absent = {
        participant.user_id for participant in participants if participant.status == "no_show"
    }
    present = [participant.user_id for participant in present_participants(participants)]
    for participant in participants:
        add_placed_state(db_session, participant.user_id, sport_format.id, op=90)

    finalize_through_results(db_session, match, present, outcome="TEAM_1")

    assert match.state == "FINALIZED"
    events = op_events(db_session, match.id)
    no_show_events = [event for event in events if event.event_type == "no_show"]
    ranked_events = [event for event in events if event.event_type == "ranked_match"]
    assert len(no_show_events) == 2
    assert {event.user_id for event in no_show_events} == absent
    # Derrota mesmo para o ausente cuja equipe venceu: nunca OP positivo.
    assert all(event.delta == -34 for event in no_show_events)
    assert all(event.expected is not None for event in no_show_events)
    assert all(event.mmr_before == event.mmr_after for event in no_show_events)
    assert len(ranked_events) == 2
    assert {event.user_id for event in ranked_events} == set(present)
    assert any(event.delta > 0 for event in ranked_events)
    assert any(event.delta < 0 for event in ranked_events)

    for user_id in absent:
        state = state_for(db_session, user_id, sport_format.id)
        assert state is not None
        assert state.op == 56


def test_no_show_rerun_does_not_duplicate_the_loss(db_session: Session) -> None:
    match, participants, sport_format = build_match_with_absences(db_session)
    present = [participant.user_id for participant in present_participants(participants)]
    for participant in participants:
        add_placed_state(db_session, participant.user_id, sport_format.id, op=90)

    finalize_through_results(db_session, match, present)
    before = op_events(db_session, match.id)
    assert len(before) == 4
    states = {
        participant.user_id: state_for(db_session, participant.user_id, sport_format.id)
        for participant in participants
    }

    again = OpService(db_session).apply_match(match.id, now=AT + timedelta(minutes=5))

    assert again.applied == 0
    assert again.already_applied is True
    assert len(op_events(db_session, match.id)) == 4
    for user_id, state in states.items():
        current = state_for(db_session, user_id, sport_format.id)
        assert current is not None and state is not None
        assert current.op == state.op


def test_no_show_in_casual_match_does_not_generate_op(db_session: Session) -> None:
    match, participants, _ = build_match_with_absences(db_session, mode="casual")
    match.final_result = "TEAM_1"
    match.finalized_at = END
    db_session.flush()

    with pytest.raises(OpNotApplicable):
        OpService(db_session).apply_match(match.id, now=AT)

    assert op_events(db_session, match.id) == []
    assert all(participant.status in ("checked_in", "no_show") for participant in participants)


def test_no_show_in_placement_records_zero_and_keeps_placement_count(db_session: Session) -> None:
    match, participants, sport_format = build_match_with_absences(
        db_session,
        absent_teams=(1,),
    )
    absent = next(participant for participant in participants if participant.status == "no_show")
    present = [participant.user_id for participant in present_participants(participants)]

    finalize_through_results(db_session, match, present)

    event = db_session.scalar(
        select(OpEvent).where(
            OpEvent.match_id == match.id,
            OpEvent.user_id == absent.user_id,
            OpEvent.event_type == "no_show",
        )
    )
    assert event is not None
    assert event.delta == 0
    assert event.op_before == 0 and event.op_after == 0
    state = state_for(db_session, absent.user_id, sport_format.id)
    assert state is not None
    assert state.placement_matches == 0
    assert state.placed_at is None


def test_no_show_waits_for_dispute_resolution(db_session: Session) -> None:
    match, participants, sport_format = build_match_with_absences(
        db_session,
        team_size=5,
        absent_teams=(1,),
    )
    present = [participant for participant in present_participants(participants)]
    absent = {
        participant.user_id for participant in participants if participant.status == "no_show"
    }
    for participant in participants:
        add_placed_state(db_session, participant.user_id, sport_format.id, op=90)

    service = ResultsService(db_session)
    service.advance(now=END)
    round_row = service.current_round(match.id)
    assert round_row is not None
    assert round_row.eligible_count == 9

    outcomes = ["TEAM_2"] * 4 + ["TEAM_1"] * 3 + ["DRAW"] * 2
    for index, (participant, outcome) in enumerate(zip(present, outcomes, strict=True)):
        service.submit_report(
            match_id=match.id,
            user_id=participant.user_id,
            round_number=1,
            outcome=outcome,
            idempotency_key=f"noshow-dispute-{index}",
            request_hash=f"hash-{index}",
            now=AT,
        )
    service.advance(now=ensure_utc(round_row.deadline) + timedelta(seconds=1))

    assert match.state == "DISPUTED"
    assert op_events(db_session, match.id) == []
    for participant in participants:
        state = state_for(db_session, participant.user_id, sport_format.id)
        assert state is not None and state.op == 90

    service.decide(
        match_id=match.id,
        decision="FINALIZE",
        reason="resultado confirmado na revisão",
        operator_id="admin:test",
        outcome="TEAM_2",
        now=AT + timedelta(hours=1),
    )

    assert match.state == "FINALIZED"
    events = op_events(db_session, match.id)
    assert len(events) == 10
    no_show_events = [event for event in events if event.event_type == "no_show"]
    assert len(no_show_events) == 1
    assert no_show_events[0].user_id in absent
    assert no_show_events[0].delta < 0
