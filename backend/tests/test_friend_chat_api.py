"""Testes HTTP do chat 1:1 entre amigos (Fase 4.1)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.v1 import friend_chat as friend_chat_api
from app.infrastructure.database.dependency import get_session
from app.modules.social.models import Friendship
from app.modules.social.service import ordered_pair
from tests.helpers_results import make_token, make_user


def api_client(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def make_friends(session: Session, first: uuid.UUID, second: uuid.UUID) -> None:
    low, high = ordered_pair(first, second)
    session.add(
        Friendship(
            user_low_id=low,
            user_high_id=high,
            requested_by=first,
            status="ACCEPTED",
        )
    )
    session.flush()


def post_message(
    api: TestClient,
    token: str,
    friend_id: uuid.UUID,
    *,
    body: str = "olá",
    key: str = "friend-chat-key-1",
):
    return api.post(
        f"/api/v1/me/friend-chats/{friend_id}/messages",
        headers={**bearer(token), "Idempotency-Key": key},
        json={"body": body},
    )


def test_friend_chat_requires_authentication(client: TestClient) -> None:
    assert client.get("/api/v1/me/friend-chats").status_code == 401
    assert client.get(f"/api/v1/me/friend-chats/{uuid.uuid4()}/messages").status_code == 401
    assert client.post(f"/api/v1/me/friend-chats/{uuid.uuid4()}/read").status_code == 401


def test_send_list_and_replay(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    make_friends(db_session, first, second)
    token = make_token(db_session, first)

    first_send = post_message(api, token, second, body="bom jogo")
    assert first_send.status_code == 201, first_send.text
    body = first_send.json()
    assert body["sender_id"] == str(first)
    assert body["body"] == "bom jogo"

    replay = post_message(api, token, second, body="bom jogo")
    assert replay.status_code == 201
    assert replay.json()["id"] == body["id"]

    conflict = post_message(api, token, second, body="outra coisa")
    assert conflict.status_code == 409
    assert conflict.json() == {"detail": {"code": "idempotency_conflict"}}

    listed = api.get("/api/v1/me/friend-chats", headers=bearer(token))
    assert listed.status_code == 200, listed.text
    chats = listed.json()["chats"]
    assert len(chats) == 1
    assert chats[0]["friend_id"] == str(second)
    assert chats[0]["last_message"]["id"] == body["id"]
    assert chats[0]["unread_count"] == 0

    messages = api.get(
        f"/api/v1/me/friend-chats/{second}/messages",
        headers=bearer(token),
    )
    assert messages.status_code == 200
    assert [item["id"] for item in messages.json()["messages"]] == [body["id"]]
    assert messages.json()["next_cursor"] is None


def test_pending_friendship_cannot_chat(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    low, high = ordered_pair(first, second)
    db_session.add(
        Friendship(
            user_low_id=low,
            user_high_id=high,
            requested_by=first,
            status="PENDING",
        )
    )
    db_session.flush()
    token = make_token(db_session, first)

    assert post_message(api, token, second).status_code == 404
    assert (
        api.get(
            f"/api/v1/me/friend-chats/{second}/messages",
            headers=bearer(token),
        ).status_code
        == 404
    )
    assert api.get("/api/v1/me/friend-chats", headers=bearer(token)).json()["chats"] == []


def test_user_cannot_read_conversation_between_friends(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    outsider = make_user(db_session)
    make_friends(db_session, second, outsider)
    make_friends(db_session, first, second)
    second_token = make_token(db_session, second)
    first_token = make_token(db_session, first)

    created = post_message(api, second_token, outsider, body="conversa privada", key="private")
    assert created.status_code == 201, created.text

    # ``first`` é amigo de ``second``, mas não participa da conversa com ``outsider``.
    assert (
        api.get(
            f"/api/v1/me/friend-chats/{outsider}/messages",
            headers=bearer(first_token),
        ).status_code
        == 404
    )
    # ``first`` só enxerga a própria lista, sem a conversa alheia.
    own_chats = api.get("/api/v1/me/friend-chats", headers=bearer(first_token))
    assert own_chats.status_code == 200
    assert own_chats.json()["chats"] == []
    # Um não-amigo também não acessa a conversa existente.
    assert (
        api.get(
            f"/api/v1/me/friend-chats/{outsider}/messages",
            headers=bearer(make_token(db_session, make_user(db_session))),
        ).status_code
        == 404
    )


def test_missing_idempotency_and_invalid_body(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    make_friends(db_session, first, second)
    token = make_token(db_session, first)

    missing = api.post(
        f"/api/v1/me/friend-chats/{second}/messages",
        headers=bearer(token),
        json={"body": "oi"},
    )
    assert missing.status_code == 422
    assert missing.json() == {"detail": {"code": "missing_idempotency_key"}}

    empty = post_message(api, token, second, body="   ", key="empty")
    assert empty.status_code == 422
    assert empty.json() == {"detail": {"code": "invalid_message"}}

    long = post_message(api, token, second, body="x" * 2001, key="long")
    assert long.status_code == 422
    assert long.json() == {"detail": {"code": "invalid_message"}}


def test_rate_limit_is_enforced(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(friend_chat_api, "FRIEND_CHAT_RATE_LIMIT_PER_MINUTE", 1)
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    make_friends(db_session, first, second)
    token = make_token(db_session, first)

    assert post_message(api, token, second, key="one").status_code == 201
    limited = post_message(api, token, second, key="two")
    assert limited.status_code == 429
    assert limited.json() == {"detail": {"code": "rate_limited"}}
    assert int(limited.headers["Retry-After"]) >= 1


def test_read_marks_conversation(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    make_friends(db_session, first, second)
    first_token = make_token(db_session, first)
    second_token = make_token(db_session, second)

    assert post_message(api, first_token, second, key="unread").status_code == 201
    before = api.get("/api/v1/me/friend-chats", headers=bearer(second_token)).json()
    assert before["chats"][0]["unread_count"] == 1

    read = api.post(
        f"/api/v1/me/friend-chats/{first}/read",
        headers=bearer(second_token),
    )
    assert read.status_code == 204

    after = api.get("/api/v1/me/friend-chats", headers=bearer(second_token)).json()
    assert after["chats"][0]["unread_count"] == 0

    no_chat = api.post(
        f"/api/v1/me/friend-chats/{make_user(db_session)}/read",
        headers=bearer(second_token),
    )
    assert no_chat.status_code == 404


def test_invalid_cursor_returns_error(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    first = make_user(db_session)
    second = make_user(db_session)
    make_friends(db_session, first, second)
    token = make_token(db_session, first)
    assert post_message(api, token, second).status_code == 201

    response = api.get(
        f"/api/v1/me/friend-chats/{second}/messages",
        headers=bearer(token),
        params={"cursor": str(uuid.uuid4())},
    )
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "invalid_cursor"}}
