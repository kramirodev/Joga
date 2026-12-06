"""Elo casual: cálculo puro, seed por nível e isolamento do MMR ranqueado."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.matches.models import Match, MatchParticipant
from app.modules.profile.models import SportFormat, UserSportProfile
from app.modules.ratings.casual import (
    CASUAL_K_FACTOR,
    casual_expected_score,
    casual_initial_rating,
    rate_casual_match,
)
from app.modules.ratings.models import CasualRatingAccount, RatingAccount, RatingEvent
from app.modules.ratings.service import RatingNotApplicable, RatingService
from tests.helpers_results import END, build_match

AT = END + timedelta(minutes=2)


def finalized_casual(
    session: Session,
    *,
    result: str = "TEAM_1",
    team_size: int = 5,
) -> tuple[Match, list[uuid.UUID], list[MatchParticipant], SportFormat]:
    match, users, participants, sport_format = build_match(
        session,
        mode="casual",
        team_size=team_size,
        checked_in=team_size * 2,
    )
    match.state = "FINALIZED"
    match.final_result = result
    match.finalized_at = END
    match.updated_at = END
    session.flush()
    return match, users, participants, sport_format


def set_level(session: Session, format_id: uuid.UUID, level: str) -> None:
    profiles = session.scalars(
        select(UserSportProfile).where(UserSportProfile.format_id == format_id)
    )
    for profile in profiles:
        profile.level = level
    session.flush()


def casual_accounts(session: Session) -> dict[uuid.UUID, CasualRatingAccount]:
    rows = session.scalars(select(CasualRatingAccount))
    return {account.user_id: account for account in rows}


def test_expected_score_is_symmetric_and_neutral_at_equal_rating() -> None:
    assert casual_expected_score(1500.0, 1500.0) == pytest.approx(0.5)
    assert casual_expected_score(1800.0, 1500.0) == pytest.approx(
        1.0 - casual_expected_score(1500.0, 1800.0)
    )
    assert casual_expected_score(1800.0, 1500.0) > 0.5


def test_elo_k40_is_zero_sum_on_equal_teams() -> None:
    updates = rate_casual_match([1500.0] * 5, [1500.0] * 5, result="TEAM_1")

    assert [update.delta for update in updates[:5]] == pytest.approx([CASUAL_K_FACTOR / 2] * 5)
    assert [update.delta for update in updates[5:]] == pytest.approx([-CASUAL_K_FACTOR / 2] * 5)
    assert sum(update.delta for update in updates) == pytest.approx(0.0)
    assert [update.result for update in updates[:5]] == ["WIN"] * 5
    assert [update.result for update in updates[5:]] == ["LOSS"] * 5


def test_draw_keeps_equal_ratings_and_is_labelled_draw() -> None:
    updates = rate_casual_match([1500.0] * 5, [1500.0] * 5, result="DRAW")

    assert all(update.delta == pytest.approx(0.0) for update in updates)
    assert {update.result for update in updates} == {"DRAW"}


@pytest.mark.parametrize("result", ["BAD", "TEAM_3"])
def test_unknown_result_is_rejected(result: str) -> None:
    with pytest.raises(ValueError):
        rate_casual_match([1500.0], [1500.0], result=result)


def test_empty_team_is_rejected() -> None:
    with pytest.raises(ValueError):
        rate_casual_match([], [1500.0], result="TEAM_1")


@pytest.mark.parametrize(
    ("level", "initial"),
    [("beginner", 1200.0), ("intermediate", 1500.0), ("advanced", 1800.0)],
)
def test_seed_uses_profile_level_on_first_casual_match(
    db_session: Session,
    level: str,
    initial: float,
) -> None:
    match, _, _, sport_format = finalized_casual(db_session, result="DRAW")
    set_level(db_session, sport_format.id, level)

    result = RatingService(db_session).apply_casual_match(match.id, now=AT)

    assert result.applied == 10
    accounts = casual_accounts(db_session)
    assert len(accounts) == 10
    assert all(account.rating == pytest.approx(initial) for account in accounts.values())
    assert all(account.matches_played == 1 for account in accounts.values())
    assert all(account.last_match_id == match.id for account in accounts.values())


def test_unknown_level_falls_back_to_default_casual_rating() -> None:
    assert casual_initial_rating(None) == 1500.0
    assert casual_initial_rating("unknown") == 1500.0


def test_win_and_loss_move_casual_rating(db_session: Session) -> None:
    match, _, participants, _ = finalized_casual(db_session, result="TEAM_1")

    RatingService(db_session).apply_casual_match(match.id, now=AT)

    accounts = casual_accounts(db_session)
    winners = {participant.user_id for participant in participants if participant.team == 1}
    for user_id, account in accounts.items():
        if user_id in winners:
            assert account.rating == pytest.approx(1520.0)
        else:
            assert account.rating == pytest.approx(1480.0)


def test_casual_draw_keeps_rating_and_counts_match(db_session: Session) -> None:
    match, _, _, _ = finalized_casual(db_session, result="DRAW")

    RatingService(db_session).apply_casual_match(match.id, now=AT)

    accounts = casual_accounts(db_session)
    assert all(account.rating == pytest.approx(1500.0) for account in accounts.values())
    assert all(account.matches_played == 1 for account in accounts.values())


def test_reapplying_casual_result_does_not_duplicate(db_session: Session) -> None:
    match, _, _, _ = finalized_casual(db_session)
    service = RatingService(db_session)
    service.apply_casual_match(match.id, now=AT)

    again = service.apply_casual_match(match.id, now=AT)

    assert again.already_applied is True
    assert again.applied == 0
    accounts = casual_accounts(db_session)
    assert {account.rating for account in accounts.values()} == {1520.0, 1480.0}
    assert all(account.matches_played == 1 for account in accounts.values())


def test_casual_application_does_not_touch_ranked_rating(db_session: Session) -> None:
    match, users, _, sport_format = finalized_casual(db_session)
    db_session.add(
        RatingAccount(
            user_id=users[0],
            format_id=sport_format.id,
            rating=1750.0,
            rating_deviation=80.0,
            volatility=0.06,
            matches_played=12,
            algorithm_version="glicko2_team_v1",
        )
    )
    db_session.flush()

    RatingService(db_session).apply_casual_match(match.id, now=AT)

    ranked = db_session.scalar(select(RatingAccount).where(RatingAccount.user_id == users[0]))
    assert ranked is not None
    assert ranked.rating == pytest.approx(1750.0)
    assert ranked.matches_played == 12
    assert db_session.scalar(select(func.count()).select_from(RatingEvent)) == 0


def test_casual_only_accepts_casual_finalized_match(db_session: Session) -> None:
    match, _, _, _ = build_match(db_session, mode="ranked")
    match.state = "FINALIZED"
    match.final_result = "TEAM_1"
    match.finalized_at = END
    db_session.flush()

    with pytest.raises(RatingNotApplicable):
        RatingService(db_session).apply_casual_match(match.id, now=AT)

    assert db_session.scalar(select(func.count()).select_from(CasualRatingAccount)) == 0
