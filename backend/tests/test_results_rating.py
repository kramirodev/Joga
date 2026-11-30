"""Finalização aplica o rating do modo na mesma transação do resultado."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc
from app.modules.matches.models import Match
from app.modules.ratings.models import CasualRatingAccount, RatingAccount, RatingEvent
from app.modules.ratings.service import RatingService
from app.modules.results.service import ResultsService
from tests.helpers_results import END, build_match

AT = END + timedelta(minutes=2)


def finalize_through_results(
    session: Session,
    match: Match,
    users: Sequence[uuid.UUID],
) -> None:
    service = ResultsService(session)
    service.advance(now=END)
    round_row = service.current_round(match.id)
    assert round_row is not None
    assert round_row.status == "OPEN"
    for index, user_id in enumerate(users):
        service.submit_report(
            match_id=match.id,
            user_id=user_id,
            round_number=1,
            outcome="TEAM_1",
            idempotency_key=f"rating-{match.id}-{index}",
            request_hash=f"hash-{index}",
            now=AT,
        )
    service.advance(now=ensure_utc(round_row.deadline) + timedelta(seconds=1))


def events_for(session: Session, match_id: uuid.UUID) -> list[RatingEvent]:
    return list(session.scalars(select(RatingEvent).where(RatingEvent.match_id == match_id)))


def test_ranked_finalize_applies_rating_once_per_player(db_session: Session) -> None:
    match, users, participants, sport_format = build_match(
        db_session,
        mode="ranked",
        checked_in=10,
    )

    finalize_through_results(db_session, match, users)

    assert match.state == "FINALIZED"
    events = events_for(db_session, match.id)
    assert len(events) == 10
    assert {event.result for event in events} == {"WIN", "LOSS"}

    accounts = {
        account.user_id: account
        for account in db_session.scalars(
            select(RatingAccount).where(RatingAccount.format_id == sport_format.id)
        )
    }
    assert len(accounts) == 10
    winners = {participant.user_id for participant in participants if participant.team == 1}
    assert all(accounts[user_id].rating > 1500 for user_id in winners)
    assert all(accounts[user_id].rating < 1500 for user_id in set(users) - winners)
    assert all(account.matches_played == 1 for account in accounts.values())

    # Reprocessar o avanço não duplica eventos nem rating.
    ResultsService(db_session).advance(now=AT + timedelta(hours=1))
    assert len(events_for(db_session, match.id)) == 10
    assert all(account.matches_played == 1 for account in accounts.values())


def test_ranked_finalize_does_not_create_casual_account(db_session: Session) -> None:
    match, users, _, _ = build_match(db_session, mode="ranked", checked_in=10)

    finalize_through_results(db_session, match, users)

    assert db_session.scalar(select(func.count()).select_from(CasualRatingAccount)) == 0


def test_casual_finalize_updates_only_casual_rating(db_session: Session) -> None:
    match, users, participants, sport_format = build_match(
        db_session,
        mode="casual",
        checked_in=10,
    )

    finalize_through_results(db_session, match, users)

    assert match.state == "FINALIZED"
    assert db_session.scalar(select(func.count()).select_from(RatingEvent)) == 0
    assert db_session.scalar(select(func.count()).select_from(RatingAccount)) == 0

    accounts = {
        account.user_id: account
        for account in db_session.scalars(
            select(CasualRatingAccount).where(CasualRatingAccount.format_id == sport_format.id)
        )
    }
    assert len(accounts) == 10
    winners = {participant.user_id for participant in participants if participant.team == 1}
    assert all(accounts[user_id].rating > 1500 for user_id in winners)
    assert all(accounts[user_id].rating < 1500 for user_id in set(users) - winners)
    assert all(account.matches_played == 1 for account in accounts.values())
    assert all(account.last_match_id == match.id for account in accounts.values())

    ratings_after = {user_id: account.rating for user_id, account in accounts.items()}

    ResultsService(db_session).advance(now=AT + timedelta(hours=1))

    assert {user_id: account.rating for user_id, account in accounts.items()} == ratings_after
    assert all(account.matches_played == 1 for account in accounts.values())


def test_rating_failure_rolls_back_finalization(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    match, users, _, _ = build_match(db_session, mode="ranked", checked_in=10)
    service = ResultsService(db_session)
    service.advance(now=END)
    round_row = service.current_round(match.id)
    assert round_row is not None
    for index, user_id in enumerate(users):
        service.submit_report(
            match_id=match.id,
            user_id=user_id,
            round_number=1,
            outcome="TEAM_1",
            idempotency_key=f"rollback-{index}",
            request_hash=f"hash-{index}",
            now=AT,
        )
    db_session.commit()

    def fail(
        self: RatingService,
        match_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> None:
        raise RuntimeError("falha de rating")

    monkeypatch.setattr(RatingService, "apply_match", fail)
    with pytest.raises(RuntimeError):
        ResultsService(db_session).advance(
            now=ensure_utc(round_row.deadline) + timedelta(seconds=1)
        )

    db_session.rollback()
    reloaded = db_session.get(Match, match.id)
    assert reloaded is not None
    assert reloaded.state == "RESULT_PENDING"
    assert reloaded.finalized_at is None
    assert events_for(db_session, match.id) == []

    # Sem a falha, a mesma rodada finaliza e aplica o rating normalmente.
    monkeypatch.undo()
    ResultsService(db_session).advance(now=ensure_utc(round_row.deadline) + timedelta(seconds=1))
    assert len(events_for(db_session, match.id)) == 10
