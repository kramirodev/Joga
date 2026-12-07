"""Presença online: heartbeat e selo/ordenação em /friends."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.identity.clock import utcnow
from app.modules.identity.models import User
from app.modules.presence.online import online_user_ids
from app.modules.profile.models import UserProfile
from app.modules.social.models import Friendship
from tests.helpers_results import make_token, make_user


def api_client(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def befriend(session: Session, first, second) -> None:  # noqa: ANN001
    low, high = sorted((first, second), key=str)
    session.add(
        Friendship(
            user_low_id=low,
            user_high_id=high,
            requested_by=first,
            status="ACCEPTED",
        )
    )


def test_heartbeat_requires_authentication(client: TestClient) -> None:
    response = client.post("/api/v1/me/presence/heartbeat")
    assert response.status_code == 401


def test_heartbeat_updates_last_seen_without_exposing_it(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    user = db_session.get(User, user_id)
    assert user is not None
    user.last_seen_at = utcnow() - timedelta(days=1)
    db_session.commit()
    db_session.refresh(user)
    old_last_seen = user.last_seen_at
    token = make_token(db_session, user_id)

    response = api.post("/api/v1/me/presence/heartbeat", headers=bearer(token))

    assert response.status_code == 200, response.text
    assert response.json() == {"online": True}
    assert "last_seen" not in response.text
    db_session.refresh(user)
    assert user.last_seen_at is not None
    assert user.last_seen_at != old_last_seen


def test_friends_mark_online_and_sort_online_first(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    owner = make_user(db_session)
    online_bruno = make_user(db_session)
    online_zeta = make_user(db_session)
    offline_ana = make_user(db_session)
    never_seen_caio = make_user(db_session)
    now = utcnow()
    moment = now - timedelta(seconds=30)

    profiles = {
        online_bruno: "Bruno",
        online_zeta: "Zeta",
        offline_ana: "Ana",
        never_seen_caio: "Caio",
    }
    for user_id, display_name in profiles.items():
        db_session.add(UserProfile(user_id=user_id, display_name=display_name))
        befriend(db_session, owner, user_id)
    db_session.get(User, online_bruno).last_seen_at = now - timedelta(seconds=30)
    db_session.get(User, online_zeta).last_seen_at = now - timedelta(minutes=2)
    db_session.get(User, offline_ana).last_seen_at = now - timedelta(minutes=5)
    db_session.commit()
    token = make_token(db_session, owner)

    online = online_user_ids(
        db_session,
        [online_bruno, online_zeta, offline_ana, never_seen_caio],
        moment,
    )
    assert online == {online_bruno, online_zeta}

    response = api.get("/api/v1/friends", headers=bearer(token))
    assert response.status_code == 200, response.text
    friends = response.json()["friends"]

    assert [item["display_name"] for item in friends] == ["Bruno", "Zeta", "Ana", "Caio"]
    assert [item["online"] for item in friends] == [True, True, False, False]
    assert "last_seen" not in response.text

    by_id = {item["user_id"]: item for item in friends}
    assert by_id[str(never_seen_caio)]["online"] is False
