"""Testes de domínio do chat 1:1 entre amigos (Fase 4.1)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc
from app.modules.social.friend_chat import (
    FriendChatAccessDenied,
    FriendChatNotFound,
    FriendChatService,
    InvalidFriendChatCursor,
    InvalidFriendChatMessage,
)
from app.modules.social.models import FriendChat, Friendship
from app.modules.social.service import ordered_pair
from tests.helpers_results import make_user

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)


def make_friendship(
    session: Session,
    first: uuid.UUID,
    second: uuid.UUID,
    *,
    status: str = "ACCEPTED",
) -> Friendship:
    low, high = ordered_pair(first, second)
    row = Friendship(
        user_low_id=low,
        user_high_id=high,
        requested_by=first,
        status=status,
        created_at=NOW,
        updated_at=NOW,
    )
    session.add(row)
    session.flush()
    return row


def test_pending_or_declined_friendship_cannot_chat(db_session: Session) -> None:
    for status in ("PENDING", "DECLINED"):
        first = make_user(db_session)
        second = make_user(db_session)
        make_friendship(db_session, first, second, status=status)
        service = FriendChatService(db_session)

        with pytest.raises(FriendChatAccessDenied):
            service.list_messages(first, second)
        with pytest.raises(FriendChatAccessDenied):
            service.send_message(first, second, "oi", now=NOW)
        with pytest.raises(FriendChatAccessDenied):
            service.mark_read(first, second, now=NOW)


def test_self_chat_is_denied(db_session: Session) -> None:
    user_id = make_user(db_session)

    with pytest.raises(FriendChatAccessDenied):
        FriendChatService(db_session).list_messages(user_id, user_id)
    with pytest.raises(FriendChatAccessDenied):
        FriendChatService(db_session).send_message(user_id, user_id, "oi", now=NOW)


def test_non_friend_cannot_read_other_conversation(db_session: Session) -> None:
    owner = make_user(db_session)
    friend = make_user(db_session)
    outsider = make_user(db_session)
    make_friendship(db_session, owner, friend)
    service = FriendChatService(db_session)
    message = service.send_message(owner, friend, "segredo", now=NOW)

    assert [entry.chat_id for entry in service.list_chats(owner)] == [message.chat_id]
    assert service.list_chats(outsider) == []
    with pytest.raises(FriendChatAccessDenied):
        service.list_messages(outsider, owner)
    with pytest.raises(FriendChatAccessDenied):
        service.send_message(outsider, friend, "oi", now=NOW)


def test_removed_friend_loses_access(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    friendship = make_friendship(db_session, first, second)
    service = FriendChatService(db_session)
    service.send_message(first, second, "oi", now=NOW)

    friendship.status = "REMOVED"
    db_session.flush()

    assert service.list_chats(first) == []
    with pytest.raises(FriendChatAccessDenied):
        service.list_messages(first, second)
    with pytest.raises(FriendChatAccessDenied):
        service.mark_read(first, second, now=NOW)


def test_send_creates_one_chat_per_pair_and_updates_activity(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    make_friendship(db_session, first, second)
    service = FriendChatService(db_session)

    sent = service.send_message(first, second, "primeira", now=NOW)
    replied = service.send_message(second, first, "resposta", now=NOW + timedelta(seconds=5))

    assert sent.chat_id == replied.chat_id
    assert db_session.scalar(select(func.count()).select_from(FriendChat)) == 1
    chat = db_session.get(FriendChat, sent.chat_id)
    assert chat is not None
    assert ensure_utc(chat.updated_at) == NOW + timedelta(seconds=5)
    assert chat.user_low_id == min(first, second, key=str)


def test_message_validation(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    make_friendship(db_session, first, second)
    service = FriendChatService(db_session)

    with pytest.raises(InvalidFriendChatMessage):
        service.send_message(first, second, "   ", now=NOW)
    with pytest.raises(InvalidFriendChatMessage):
        service.send_message(first, second, "x" * 2001, now=NOW)
    with pytest.raises(ValueError):
        service.list_messages(first, second, limit=101)
    with pytest.raises(ValueError):
        service.list_messages(first, second, limit=0)


def test_history_is_paginated_by_cursor(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    make_friendship(db_session, first, second)
    service = FriendChatService(db_session)
    created = [
        service.send_message(
            first,
            second,
            f"msg-{index}",
            now=NOW + timedelta(seconds=index),
        )
        for index in range(5)
    ]

    first_page = service.list_messages(first, second, limit=2)
    assert [message.id for message in first_page.messages] == [created[3].id, created[4].id]
    assert first_page.next_cursor == created[3].id

    second_page = service.list_messages(first, second, cursor=first_page.next_cursor, limit=2)
    assert [message.id for message in second_page.messages] == [created[1].id, created[2].id]
    assert second_page.next_cursor == created[1].id

    last_page = service.list_messages(first, second, cursor=second_page.next_cursor, limit=2)
    assert [message.id for message in last_page.messages] == [created[0].id]
    assert last_page.next_cursor is None


def test_cursor_from_another_chat_is_rejected(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    other = make_user(db_session)
    make_friendship(db_session, first, second)
    make_friendship(db_session, first, other)
    service = FriendChatService(db_session)
    foreign = service.send_message(first, other, "outra conversa", now=NOW)

    with pytest.raises(InvalidFriendChatCursor):
        service.list_messages(first, second, cursor=foreign.id)
    with pytest.raises(InvalidFriendChatCursor):
        service.list_messages(first, second, cursor=uuid.uuid4())


def test_unread_count_and_mark_read(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    make_friendship(db_session, first, second)
    service = FriendChatService(db_session)

    service.send_message(first, second, "um", now=NOW)
    service.send_message(first, second, "dois", now=NOW + timedelta(seconds=1))

    entry = service.list_chats(second)[0]
    assert entry.friend_id == first
    assert entry.unread_count == 2
    assert entry.last_message is not None
    assert entry.last_message.body == "dois"
    assert service.list_chats(first)[0].unread_count == 0

    chat = db_session.get(FriendChat, entry.chat_id)
    assert chat is not None
    activity = ensure_utc(chat.updated_at)
    service.mark_read(second, first, now=NOW + timedelta(seconds=2))
    db_session.refresh(chat)
    # Ler não é atividade: a ordem da lista continua sendo a última mensagem.
    assert ensure_utc(chat.updated_at) == activity
    assert service.list_chats(second)[0].unread_count == 0

    service.send_message(first, second, "três", now=NOW + timedelta(seconds=3))
    assert service.list_chats(second)[0].unread_count == 1


def test_mark_read_requires_existing_conversation(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    make_friendship(db_session, first, second)

    with pytest.raises(FriendChatNotFound):
        FriendChatService(db_session).mark_read(first, second, now=NOW)


def test_empty_history_for_friends_without_conversation(db_session: Session) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    make_friendship(db_session, first, second)

    page = FriendChatService(db_session).list_messages(first, second)

    assert page.messages == []
    assert page.next_cursor is None
    assert FriendChatService(db_session).list_chats(first) == []
