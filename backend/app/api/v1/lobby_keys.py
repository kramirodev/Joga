"""Saldo e extrato das Chaves de Lobby (ADR 0082)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.infrastructure.database.dependency import get_session
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.lobby_keys.models import LobbyKey, LobbyKeyEvent
from app.modules.lobby_keys.service import balance, events_for, keys_for

router = APIRouter(tags=["lobby-keys"])


class LobbyKeyView(BaseModel):
    id: UUID
    source: str
    status: str
    season_id: UUID | None
    lobby_id: UUID | None
    granted_at: datetime
    consumed_at: datetime | None
    expires_at: datetime


class LobbyKeyEventView(BaseModel):
    id: UUID
    key_id: UUID
    kind: str
    lobby_id: UUID | None
    created_at: datetime
    metadata: dict[str, Any]


class LobbyKeysResponse(BaseModel):
    balance: int
    keys: list[LobbyKeyView]
    events: list[LobbyKeyEventView]


def _key_view(key: LobbyKey) -> LobbyKeyView:
    return LobbyKeyView(
        id=key.id,
        source=key.source,
        status=key.status,
        season_id=key.season_id,
        lobby_id=key.held_lobby_id,
        granted_at=key.granted_at,
        consumed_at=key.consumed_at,
        expires_at=key.expires_at,
    )


def _event_view(event: LobbyKeyEvent) -> LobbyKeyEventView:
    return LobbyKeyEventView(
        id=event.id,
        key_id=event.key_id,
        kind=event.kind,
        lobby_id=event.lobby_id,
        created_at=event.created_at,
        metadata=event.event_metadata,
    )


@router.get("/me/lobby-keys", response_model=LobbyKeysResponse)
def read_my_lobby_keys(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> LobbyKeysResponse:
    """Somente as chaves e o extrato do próprio jogador; sem terceiros."""

    available = balance(session, current.user_id)
    session.commit()
    return LobbyKeysResponse(
        balance=available,
        keys=[_key_view(key) for key in keys_for(session, current.user_id)],
        events=[_event_view(event) for event in events_for(session, current.user_id)],
    )
