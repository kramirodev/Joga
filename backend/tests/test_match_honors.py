"""Honra pós-partida e Trust Factor (ADR 0084/0041)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.matches.models import MatchHonor, MatchHonorSubmission
from app.modules.ratings.models import TrustAccount, TrustEvent
from app.modules.ratings.trust import TrustService
from tests.helpers_results import build_match, make_token, make_user

NOW = datetime.now(UTC)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def honor_match(
    session: Session,
    *,
    end: datetime | None = None,
    checked_in: int = 10,
) -> tuple[uuid.UUID, list[uuid.UUID]]:
    match_end = end or NOW + timedelta(hours=1)
    match, users, _, _ = build_match(
        session,
        checked_in=checked_in,
        state="FINALIZED",
        start=match_end - timedelta(hours=2),
        end=match_end,
    )
    session.flush()
    return match.id, users


def set_trust(session: Session, user_id: uuid.UUID, score: int) -> None:
    session.add(TrustAccount(user_id=user_id, score=score))
    session.flush()


def post_honors(
    api: TestClient,
    token: str,
    match_id: uuid.UUID,
    user_ids: list[uuid.UUID],
):  # noqa: ANN201
    return api.post(
        f"/api/v1/matches/{match_id}/honors",
        headers=bearer(token),
        json={"user_ids": [str(item) for item in user_ids]},
    )


def test_skip_zero_honors_marks_submission(api: TestClient, db_session: Session) -> None:
    match_id, users = honor_match(db_session)
    token = make_token(db_session, users[0])

    response = post_honors(api, token, match_id, [])
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["submitted"] is True
    assert body["skipped"] is True
    assert body["my_honoree_ids"] == []
    assert db_session.scalar(select(func.count()).select_from(MatchHonor)) == 0
    assert db_session.scalar(select(func.count()).select_from(MatchHonorSubmission)) == 1


def test_one_and_two_honors_are_accepted(api: TestClient, db_session: Session) -> None:
    match_id, users = honor_match(db_session)
    voter_token = make_token(db_session, users[0])
    set_trust(db_session, users[1], 95)
    set_trust(db_session, users[2], 95)

    one = post_honors(api, voter_token, match_id, [users[1]])
    assert one.status_code == 200, one.text
    assert one.json()["my_honoree_ids"] == [str(users[1])]

    second = post_honors(api, make_token(db_session, users[3]), match_id, [users[1], users[2]])
    assert second.status_code == 200, second.text
    assert set(second.json()["my_honoree_ids"]) == {str(users[1]), str(users[2])}
    assert db_session.scalar(select(func.count()).select_from(MatchHonor)) == 3


def test_three_honors_self_and_non_participant_are_rejected(
    api: TestClient,
    db_session: Session,
) -> None:
    match_id, users = honor_match(db_session)
    token = make_token(db_session, users[0])
    outsider = make_user(db_session)
    db_session.commit()

    too_many = post_honors(api, token, match_id, [users[1], users[2], users[3]])
    assert too_many.status_code == 422
    assert too_many.json()["detail"]["code"] == "honor_limit_exceeded"

    myself = post_honors(api, token, match_id, [users[0]])
    assert myself.status_code == 422
    assert myself.json()["detail"]["code"] == "honor_self_invalid"

    unknown = post_honors(api, token, match_id, [outsider])
    assert unknown.status_code == 403
    assert unknown.json()["detail"]["code"] == "honor_not_participant"

    outsider_token = make_token(db_session, outsider)
    outside_voter = post_honors(api, outsider_token, match_id, [users[1]])
    assert outside_voter.status_code == 403
    assert outside_voter.json()["detail"]["code"] == "honor_not_participant"


def test_window_is_closed_after_48_hours(api: TestClient, db_session: Session) -> None:
    match_id, users = honor_match(
        db_session,
        end=NOW - timedelta(hours=49),
    )
    token = make_token(db_session, users[0])

    response = post_honors(api, token, match_id, [users[1]])
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "honor_window_closed"

    state = api.get(f"/api/v1/matches/{match_id}/honors", headers=bearer(token))
    assert state.status_code == 200, state.text
    assert state.json()["window_open"] is False


def test_replay_is_idempotent_and_different_list_conflicts(
    api: TestClient,
    db_session: Session,
) -> None:
    match_id, users = honor_match(db_session)
    token = make_token(db_session, users[0])
    set_trust(db_session, users[1], 95)

    first = post_honors(api, token, match_id, [users[1]])
    assert first.status_code == 200, first.text
    replay = post_honors(api, token, match_id, [users[1]])
    assert replay.status_code == 200, replay.text
    assert replay.json()["submitted"] is True
    assert db_session.scalar(select(func.count()).select_from(MatchHonor)) == 1
    assert db_session.scalar(select(func.count()).select_from(MatchHonorSubmission)) == 1
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(TrustEvent)
            .where(TrustEvent.event_type == "honor_received")
        )
        == 1
    )

    different = post_honors(api, token, match_id, [users[2]])
    assert different.status_code == 409
    assert different.json()["detail"]["code"] == "honor_already_submitted"


def test_get_does_not_leak_other_voters(api: TestClient, db_session: Session) -> None:
    match_id, users = honor_match(db_session)
    voter_token = make_token(db_session, users[0])
    other_token = make_token(db_session, users[1])

    post_honors(api, voter_token, match_id, [users[2]])

    mine = api.get(f"/api/v1/matches/{match_id}/honors", headers=bearer(voter_token))
    assert mine.status_code == 200
    assert mine.json()["my_honoree_ids"] == [str(users[2])]

    other = api.get(f"/api/v1/matches/{match_id}/honors", headers=bearer(other_token))
    assert other.status_code == 200
    body = other.json()
    assert body["submitted"] is False
    assert body["my_honoree_ids"] == []


def test_trust_honor_caps_per_match_and_week(db_session: Session) -> None:
    first_match, users = honor_match(db_session)
    second_match, _ = honor_match(db_session)
    honoree = users[0]
    set_trust(db_session, honoree, 90)
    service = TrustService(db_session)

    deltas = [
        service.apply_event(honoree, "honor_received", match_id=first_match, now=NOW).details[
            "delta"
        ]
        for _ in range(3)
    ]
    assert deltas == [1, 1, 0]

    weekly_user = make_user(db_session)
    set_trust(db_session, weekly_user, 50)
    for _ in range(6):
        db_session.add(
            TrustEvent(
                user_id=weekly_user,
                match_id=first_match,
                event_type="honor_received",
                severity=0,
                details={"delta": 1},
                created_at=NOW - timedelta(hours=1),
            )
        )
    db_session.flush()
    weekly = TrustService(db_session).apply_event(
        weekly_user,
        "honor_received",
        match_id=second_match,
        now=NOW,
    )
    assert weekly.details["delta"] == 0

    account = db_session.get(TrustAccount, honoree)
    assert account is not None and account.score == 92
