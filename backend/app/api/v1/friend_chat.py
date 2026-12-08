"""Endpoints HTTP do chat 1:1 entre amigos."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.core.text import MultilineText
from app.infrastructure.database.dependency import get_session
from app.modules.idempotency import service as idempotency
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.ratelimit.service import RateLimitExceeded
from app.modules.ratelimit.service import enforce as enforce_rate_limit
from app.modules.realtime.manager import manager
from app.modules.social.friend_chat import (
    FriendChatAccessDenied,
    FriendChatEntry,
    FriendChatNotFound,
    FriendChatService,
    InvalidFriendChatCursor,
    InvalidFriendChatMessage,
)
from app.modules.social.models import FriendChatMessage

router = APIRouter(prefix="/me/friend-chats", tags=["friend-chat"])

FRIEND_CHAT_RATE_LIMIT_PER_MINUTE = 20


class FriendChatMessageView(BaseModel):
    id: UUID
    chat_id: UUID
    sender_id: UUID
    body: str
    created_at: datetime


class FriendChatView(BaseModel):
    chat_id: UUID
    friend_id: UUID
    friend_name: str | None
    friend_tag: str
    last_message: FriendChatMessageView | None
    unread_count: int


class FriendChatsResponse(BaseModel):
    chats: list[FriendChatView]


class FriendChatMessagesResponse(BaseModel):
    messages: list[FriendChatMessageView]
    next_cursor: UUID | None


class FriendChatMessageRequest(BaseModel):
    body: MultilineText


def _error(code: str, status_code: int) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


def _handle(exc: Exception) -> HTTPException:
    if isinstance(exc, (FriendChatAccessDenied, FriendChatNotFound)):
        return _error("friend_chat_not_found", status.HTTP_404_NOT_FOUND)
    if isinstance(exc, InvalidFriendChatMessage):
        return _error("invalid_message", status.HTTP_422_UNPROCESSABLE_CONTENT)
    if isinstance(exc, InvalidFriendChatCursor):
        return _error("invalid_cursor", status.HTTP_422_UNPROCESSABLE_CONTENT)
    if isinstance(exc, RateLimitExceeded):
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "rate_limited"},
            headers={"Retry-After": str(exc.retry_after_seconds)},
        )
    if isinstance(exc, idempotency.IdempotencyConflict):
        return _error("idempotency_conflict", status.HTTP_409_CONFLICT)
    if isinstance(exc, idempotency.IdempotencyInProgress):
        return _error("idempotency_in_progress", status.HTTP_409_CONFLICT)
    raise exc


def _message_view(message: FriendChatMessage) -> FriendChatMessageView:
    return FriendChatMessageView(
        id=message.id,
        chat_id=message.chat_id,
        sender_id=message.sender_id,
        body=message.body,
        created_at=message.created_at,
    )


def _chat_view(entry: FriendChatEntry) -> FriendChatView:
    return FriendChatView(
        chat_id=entry.chat_id,
        friend_id=entry.friend_id,
        friend_name=entry.friend_name,
        friend_tag=entry.friend_tag,
        last_message=(
            _message_view(entry.last_message) if entry.last_message is not None else None
        ),
        unread_count=entry.unread_count,
    )


@router.get("", response_model=FriendChatsResponse)
def list_chats(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> FriendChatsResponse:
    entries = FriendChatService(session).list_chats(current.user_id)
    return FriendChatsResponse(chats=[_chat_view(entry) for entry in entries])


@router.get("/{friend_id}/messages", response_model=FriendChatMessagesResponse)
def list_messages(
    friend_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    cursor: Annotated[UUID | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> FriendChatMessagesResponse:
    try:
        page = FriendChatService(session).list_messages(
            current.user_id,
            friend_id,
            cursor=cursor,
            limit=limit,
        )
    except (FriendChatAccessDenied, InvalidFriendChatCursor) as exc:
        raise _handle(exc) from None
    return FriendChatMessagesResponse(
        messages=[_message_view(message) for message in page.messages],
        next_cursor=page.next_cursor,
    )


@router.post(
    "/{friend_id}/messages",
    response_model=FriendChatMessageView,
    status_code=status.HTTP_201_CREATED,
)
async def send_message(
    friend_id: UUID,
    payload: FriendChatMessageRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> FriendChatMessageView | JSONResponse:
    if idempotency_key is None or not idempotency_key.strip():
        raise _error("missing_idempotency_key", status.HTTP_422_UNPROCESSABLE_CONTENT)
    if len(idempotency_key) > 120:
        raise _error("invalid_idempotency_key", status.HTTP_422_UNPROCESSABLE_CONTENT)
    scope = f"friend-chat-message:{current.user_id}:{friend_id}"
    request_hash = idempotency.payload_hash({"body": payload.body})
    try:
        stored = idempotency.begin(
            session,
            scope=scope,
            key=idempotency_key,
            request_hash=request_hash,
        )
    except (idempotency.IdempotencyConflict, idempotency.IdempotencyInProgress) as exc:
        session.rollback()
        raise _handle(exc) from None
    if stored is not None:
        return JSONResponse(status_code=stored.status_code, content=stored.body)

    try:
        enforce_rate_limit(
            session,
            scope="friend-chat-message",
            key=f"{current.user_id}:{friend_id}",
            limit=FRIEND_CHAT_RATE_LIMIT_PER_MINUTE,
            now=None,
        )
        message = FriendChatService(session).send_message(
            current.user_id,
            friend_id,
            payload.body,
        )
        response = _message_view(message)
        idempotency.finish(
            session,
            scope=scope,
            key=idempotency_key,
            status_code=status.HTTP_201_CREATED,
            body=response.model_dump(mode="json"),
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001 - convertido para erro de negócio
        session.rollback()
        raise _handle(exc) from None

    event = {
        "type": "friend_chat.message.created",
        "data": response.model_dump(mode="json"),
    }
    await manager.publish_user(friend_id, event)
    await manager.publish_user(current.user_id, event)
    return response


@router.post("/{friend_id}/read", status_code=status.HTTP_204_NO_CONTENT)
def mark_read(
    friend_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> None:
    try:
        FriendChatService(session).mark_read(current.user_id, friend_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001 - convertido para erro de negócio
        session.rollback()
        raise _handle(exc) from None
