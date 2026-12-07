"""Avatar público nos payloads que listam pessoas (ADR 0073)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.avatar.models import UserAvatar
from app.modules.avatar.public import avatar_url_for, avatar_urls_for
from app.modules.avatar.storage import get_avatar_storage
from app.modules.clans.models import Clan, ClanMember
from app.modules.ratings.models import ALGORITHM_VERSION, RatingAccount, SeasonPlacement
from app.modules.season.models import Season
from app.modules.social.models import Friendship
from app.modules.venues.storage import LocalPhotoStorage
from tests.helpers_results import build_match, make_format, make_token, make_user

AVATAR_BYTES = b"\xff\xd8\xff\xe0avatar-de-teste"
AVATAR_PATH = "/api/v1/users/{user_id}/avatar/content"


@dataclass
class PublicApi:
    client: TestClient
    session: Session
    storage: LocalPhotoStorage


@pytest.fixture
def public_api(
    client: TestClient,
    db_session: Session,
    tmp_path,  # noqa: ANN001
) -> PublicApi:
    storage = LocalPhotoStorage(tmp_path)

    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_avatar_storage] = lambda: storage
    return PublicApi(client, db_session, storage)


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def give_avatar(api: PublicApi, user_id: uuid.UUID) -> str:
    key = api.storage.save(AVATAR_BYTES)
    api.session.add(
        UserAvatar(
            user_id=user_id,
            source="preset",
            storage_key=key,
            content_type="image/jpeg",
            size_bytes=len(AVATAR_BYTES),
            width=1,
            height=1,
        )
    )
    api.session.commit()
    return AVATAR_PATH.format(user_id=user_id)


def assert_no_external_avatar(payload: str) -> None:
    lowered = payload.lower()
    assert "cdninstagram" not in lowered
    assert "instagram" not in lowered


def test_helper_and_profile_avatar_urls(public_api: PublicApi) -> None:
    api = public_api
    viewer = make_user(api.session)
    without = make_user(api.session)
    with_avatar = make_user(api.session)
    viewer_token = make_token(api.session, viewer)
    with_token = make_token(api.session, with_avatar)
    expected = give_avatar(api, with_avatar)

    assert avatar_urls_for(api.session, [without, with_avatar]) == {with_avatar: expected}
    assert avatar_url_for(api.session, without) is None

    no_avatar = api.client.get(f"/api/v1/users/{without}", headers=bearer(viewer_token))
    assert no_avatar.status_code == 200, no_avatar.text
    assert no_avatar.json()["avatar_url"] is None

    public = api.client.get(f"/api/v1/users/{with_avatar}", headers=bearer(viewer_token))
    assert public.status_code == 200, public.text
    assert public.json()["avatar_url"] == expected
    assert_no_external_avatar(public.text)

    me = api.client.get("/api/v1/me/profile", headers=bearer(with_token))
    assert me.status_code == 200, me.text
    assert me.json()["avatar_url"] == expected
    assert_no_external_avatar(me.text)

    without_token = make_token(api.session, without)
    my_without = api.client.get("/api/v1/me/profile", headers=bearer(without_token))
    assert my_without.status_code == 200, my_without.text
    assert my_without.json()["avatar_url"] is None


def test_friends_list_mixes_avatar_and_null(public_api: PublicApi) -> None:
    api = public_api
    owner = make_user(api.session)
    friend_with = make_user(api.session)
    friend_without = make_user(api.session)
    expected = give_avatar(api, friend_with)
    for friend in (friend_with, friend_without):
        low, high = sorted((owner, friend), key=str)
        api.session.add(
            Friendship(
                user_low_id=low,
                user_high_id=high,
                requested_by=owner,
                status="ACCEPTED",
            )
        )
    api.session.commit()
    token = make_token(api.session, owner)

    response = api.client.get("/api/v1/friends", headers=bearer(token))
    assert response.status_code == 200, response.text
    friends = {item["user_id"]: item["avatar_url"] for item in response.json()["friends"]}
    assert friends[str(friend_with)] == expected
    assert friends[str(friend_without)] is None
    assert_no_external_avatar(response.text)


def test_clan_members_list_mixes_avatar_and_null(public_api: PublicApi) -> None:
    api = public_api
    owner = make_user(api.session)
    member_with = make_user(api.session)
    member_without = make_user(api.session)
    expected = give_avatar(api, member_with)
    clan = Clan(name="Time do Avatar", tag="#A1B2", join_policy="open", created_by=owner)
    api.session.add(clan)
    api.session.flush()
    for user_id, role in ((owner, "owner"), (member_with, "member"), (member_without, "member")):
        api.session.add(ClanMember(clan_id=clan.id, user_id=user_id, role=role))
    api.session.commit()
    token = make_token(api.session, owner)

    response = api.client.get(f"/api/v1/clans/{clan.id}/members", headers=bearer(token))
    assert response.status_code == 200, response.text
    members = {item["user_id"]: item["avatar_url"] for item in response.json()["members"]}
    assert members[str(member_with)] == expected
    assert members[str(member_without)] is None
    assert_no_external_avatar(response.text)


def test_ranking_entries_mix_avatar_and_null(public_api: PublicApi) -> None:
    api = public_api
    _, sport_format = make_format(api.session)
    with_avatar = make_user(api.session)
    without = make_user(api.session)
    expected = give_avatar(api, with_avatar)
    season = api.session.query(Season).filter(Season.status == "active").first()
    assert season is not None
    for user_id, rating in ((with_avatar, 1700.0), (without, 1600.0)):
        api.session.add(
            RatingAccount(
                user_id=user_id,
                format_id=sport_format.id,
                rating=rating,
                rating_deviation=80.0,
                volatility=0.06,
                matches_played=10,
                algorithm_version=ALGORITHM_VERSION,
                last_rated_at=datetime(2026, 12, 1, tzinfo=UTC),
            )
        )
        api.session.add(SeasonPlacement(user_id=user_id, season_id=season.id, matches_played=10))
    api.session.commit()
    token = make_token(api.session, without)

    response = api.client.get(
        f"/api/v1/rankings?format_id={sport_format.id}",
        headers=bearer(token),
    )
    assert response.status_code == 200, response.text
    entries = {item["user_id"]: item["avatar_url"] for item in response.json()["entries"]}
    assert entries[str(with_avatar)] == expected
    assert entries[str(without)] is None
    assert_no_external_avatar(response.text)


def test_match_participants_mix_avatar_and_null(public_api: PublicApi) -> None:
    api = public_api
    match, users, _, _ = build_match(api.session)
    expected = give_avatar(api, users[0])
    api.session.commit()
    token = make_token(api.session, users[1])

    response = api.client.get(f"/api/v1/matches/{match.id}", headers=bearer(token))
    assert response.status_code == 200, response.text
    participants = {item["user_id"]: item["avatar_url"] for item in response.json()["participants"]}
    assert participants[str(users[0])] == expected
    assert participants[str(users[2])] is None
    assert_no_external_avatar(response.text)


def test_avatar_content_requires_authentication_and_avatar(public_api: PublicApi) -> None:
    api = public_api
    viewer = make_user(api.session)
    with_avatar = make_user(api.session)
    without = make_user(api.session)
    give_avatar(api, with_avatar)
    token = make_token(api.session, viewer)

    unauthenticated = api.client.get(AVATAR_PATH.format(user_id=with_avatar))
    assert unauthenticated.status_code == 401

    missing = api.client.get(
        AVATAR_PATH.format(user_id=without),
        headers=bearer(token),
    )
    assert missing.status_code == 404
    assert missing.json()["detail"]["code"] == "avatar_not_found"

    content = api.client.get(
        AVATAR_PATH.format(user_id=with_avatar),
        headers=bearer(token),
    )
    assert content.status_code == 200, content.text
    assert content.content == AVATAR_BYTES
    assert content.headers["content-type"] == "image/jpeg"
    assert content.headers["cache-control"] == "no-store"
