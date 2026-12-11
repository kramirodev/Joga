"""Reconciliação de partidas finalizadas sem evento de OP (ADR 0092 §2.10)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.matches.models import MatchParticipant
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.reconciliation import reconcile_missing_op
from app.modules.ratings.service import RatingService
from app.modules.season.models import Season
from tests.helpers_results import END, make_format, make_user
from tests.test_op_progression import AT, active_season_id, add_ranked_match

PAST_MOMENT = datetime(2026, 8, 15, 22, 0, tzinfo=UTC)


def count_events(session: Session, match_id: object) -> int:
    return int(
        session.scalar(
            select(func.count()).select_from(OpEvent).where(OpEvent.match_id == match_id)
        )
        or 0
    )


def events_for(session: Session, match_id: object) -> list[OpEvent]:
    return list(session.scalars(select(OpEvent).where(OpEvent.match_id == match_id)))


def test_dry_run_detects_without_writing(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session) for _ in range(2)]
    match = add_ranked_match(db_session, users, sport_format)
    RatingService(db_session).apply_match(match.id, now=AT)
    db_session.commit()

    result = reconcile_missing_op(db_session, dry_run=True)

    assert result.dry_run is True
    assert result.candidates == 1
    assert result.applied == 1
    assert result.events == 2
    assert result.errors == 0
    # Nada de OP persistido: nem ledger, nem projeção.
    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0
    assert db_session.scalar(select(func.count()).select_from(PlayerSeasonOp)) == 0


def test_execution_applies_present_and_absent_once(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=2)
    users = [make_user(db_session) for _ in range(4)]
    match = add_ranked_match(db_session, users, sport_format)
    participants = list(
        db_session.scalars(select(MatchParticipant).where(MatchParticipant.match_id == match.id))
    )
    absent = participants[0]
    absent.status = "no_show"
    db_session.flush()
    RatingService(db_session).apply_match(match.id, now=AT)

    result = reconcile_missing_op(db_session, dry_run=False, batch_size=10)

    assert result.candidates == 1
    assert result.applied == 1
    assert result.events == 4
    events = events_for(db_session, match.id)
    assert len(events) == 4
    assert [event for event in events if event.event_type == "no_show"][0].user_id == (
        absent.user_id
    )
    assert len([event for event in events if event.event_type == "placement"]) == 3

    # Reexecução não encontra mais candidatos e não duplica nada.
    again = reconcile_missing_op(db_session, dry_run=False, batch_size=10)

    assert again.candidates == 0
    assert again.applied == 0
    assert again.events == 0
    assert count_events(db_session, match.id) == 4


def test_existing_event_is_never_reprocessed(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session) for _ in range(2)]
    match = add_ranked_match(db_session, users, sport_format)
    RatingService(db_session).apply_match(match.id, now=AT)
    first = reconcile_missing_op(db_session, dry_run=False)
    assert first.applied == 1
    assert count_events(db_session, match.id) == 2

    # Participante tardio (dado divergente) sem evento e sem MMR: a partida
    # volta a ser candidata, mas quem já tem evento não é reprocessado.
    late = make_user(db_session)
    db_session.add(
        MatchParticipant(
            match_id=match.id,
            user_id=late,
            team=1,
            level="intermediate",
            status="checked_in",
        )
    )
    db_session.flush()

    result = reconcile_missing_op(db_session, dry_run=False)

    assert result.candidates == 1
    assert result.applied == 0
    assert result.already == 1
    assert result.events == 0
    assert count_events(db_session, match.id) == 2
    assert (
        db_session.get(PlayerSeasonOp, (late, sport_format.id, active_season_id(db_session)))
        is None
    )


def test_previous_season_match_uses_season_at_finalized_at(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session) for _ in range(2)]
    past_season = Season(
        code="2026-Q3-recon",
        starts_at=datetime(2026, 7, 1, tzinfo=UTC),
        ends_at=datetime(2026, 10, 1, tzinfo=UTC),
        status="active",
    )
    db_session.add(past_season)
    db_session.flush()

    match = add_ranked_match(db_session, users, sport_format)
    match.finalized_at = PAST_MOMENT
    db_session.flush()
    RatingService(db_session).apply_match(match.id, now=PAST_MOMENT)
    db_session.commit()
    current_season = active_season_id(db_session)
    assert current_season != past_season.id

    result = reconcile_missing_op(db_session, dry_run=False)

    assert result.applied == 1
    events = events_for(db_session, match.id)
    assert len(events) == 2
    assert {event.season_id for event in events} == {past_season.id}
    assert all(event.season_id != current_season for event in events)
    states = list(
        db_session.scalars(select(PlayerSeasonOp).where(PlayerSeasonOp.season_id == past_season.id))
    )
    assert len(states) == 2
    assert all(state.placement_matches == 1 for state in states)


def test_disputed_and_cancelled_matches_are_not_candidates(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    for state in ("DISPUTED", "CANCELLED"):
        users = [make_user(db_session) for _ in range(2)]
        add_ranked_match(db_session, users, sport_format, state=state)

    result = reconcile_missing_op(db_session, dry_run=False)

    assert result.candidates == 0
    assert result.applied == 0
    assert result.skipped == 0
    assert result.errors == 0
    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0
    assert db_session.scalar(select(func.count()).select_from(PlayerSeasonOp)) == 0


def test_since_skips_matches_finalized_before_the_window(db_session: Session) -> None:
    _, sport_format = make_format(db_session, team_size=1)
    users = [make_user(db_session) for _ in range(2)]
    match = add_ranked_match(db_session, users, sport_format)
    RatingService(db_session).apply_match(match.id, now=AT)
    db_session.commit()

    result = reconcile_missing_op(
        db_session,
        dry_run=True,
        since=END + timedelta(hours=1),
    )

    assert result.candidates == 0
    assert result.applied == 0
    assert db_session.scalar(select(func.count()).select_from(OpEvent)) == 0
    assert match.state == "FINALIZED"
