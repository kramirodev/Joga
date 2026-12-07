"""Regras transacionais das Chaves de Lobby (ADR 0082)."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.lobby_keys.models import (
    LOBBY_KEY_EVENT_KINDS,
    LOBBY_KEY_SOURCES,
    LobbyKey,
    LobbyKeyEvent,
)


class LobbyKeyError(Exception):
    """Erro de domínio das chaves."""


class LobbyKeyRequired(LobbyKeyError):
    """Não há chave AVAILABLE não expirada para reservar."""


class LobbyKeyInvalid(LobbyKeyError):
    """Fonte ou transição inválida."""


def _event(
    session: Session,
    key: LobbyKey,
    kind: str,
    *,
    now: datetime,
    lobby_id: uuid.UUID | None = None,
    actor_user_id: uuid.UUID | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    if kind not in LOBBY_KEY_EVENT_KINDS:
        raise LobbyKeyInvalid(kind)
    session.add(
        LobbyKeyEvent(
            key_id=key.id,
            kind=kind,
            lobby_id=lobby_id,
            actor_user_id=actor_user_id,
            event_metadata=metadata or {},
            created_at=now,
        )
    )


def grant(
    session: Session,
    *,
    user_id: uuid.UUID,
    source: str,
    expires_at: datetime,
    season_id: uuid.UUID | None = None,
    source_ref: str | None = None,
    actor_user_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> LobbyKey:
    """Concede uma chave AVAILABLE e registra o evento ``granted``."""

    if source not in LOBBY_KEY_SOURCES:
        raise LobbyKeyInvalid(source)
    moment = ensure_utc(now or utcnow())
    key = LobbyKey(
        user_id=user_id,
        source=source,
        status="AVAILABLE",
        season_id=season_id,
        source_ref=source_ref,
        granted_at=moment,
        expires_at=ensure_utc(expires_at),
    )
    session.add(key)
    session.flush()
    _event(
        session,
        key,
        "granted",
        now=moment,
        actor_user_id=actor_user_id,
        metadata={"source": source, "source_ref": source_ref},
    )
    session.flush()
    return key


def expire_lazy(
    session: Session,
    user_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> int:
    """Marca como EXPIRED as chaves AVAILABLE vencidas do jogador."""

    moment = ensure_utc(now or utcnow())
    expired = session.scalars(
        select(LobbyKey)
        .where(
            LobbyKey.user_id == user_id,
            LobbyKey.status == "AVAILABLE",
            LobbyKey.expires_at <= moment,
        )
        .with_for_update()
    ).all()
    for key in expired:
        key.status = "EXPIRED"
        _event(
            session,
            key,
            "expired",
            now=moment,
            metadata={"expires_at": key.expires_at.isoformat()},
        )
    if expired:
        session.flush()
    return len(expired)


def balance(
    session: Session,
    user_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> int:
    """Saldo disponível após aplicar a expiração preguiçosa."""

    moment = ensure_utc(now or utcnow())
    expire_lazy(session, user_id, now=moment)
    return int(
        session.scalar(
            select(func.count(LobbyKey.id)).where(
                LobbyKey.user_id == user_id,
                LobbyKey.status == "AVAILABLE",
            )
        )
        or 0
    )


def hold_for_lobby(
    session: Session,
    *,
    user_id: uuid.UUID,
    lobby_id: uuid.UUID,
    now: datetime | None = None,
    actor_user_id: uuid.UUID | None = None,
) -> LobbyKey:
    """Reserva a chave AVAILABLE mais antiga para o lobby, com lock."""

    moment = ensure_utc(now or utcnow())
    expire_lazy(session, user_id, now=moment)
    key = session.scalars(
        select(LobbyKey)
        .where(
            LobbyKey.user_id == user_id,
            LobbyKey.status == "AVAILABLE",
            LobbyKey.expires_at > moment,
        )
        .order_by(LobbyKey.granted_at.asc(), LobbyKey.id.asc())
        .with_for_update()
    ).first()
    if key is None:
        raise LobbyKeyRequired
    key.status = "HELD"
    key.held_lobby_id = lobby_id
    _event(
        session,
        key,
        "held",
        now=moment,
        lobby_id=lobby_id,
        actor_user_id=actor_user_id,
    )
    session.flush()
    return key


def held_key_for_lobby(session: Session, lobby_id: uuid.UUID) -> LobbyKey | None:
    """Chave HELD do lobby, se ainda houver uma reserva ativa."""

    return session.scalars(
        select(LobbyKey).where(
            LobbyKey.held_lobby_id == lobby_id,
            LobbyKey.status == "HELD",
        )
    ).first()


def consume_for_lobby(
    session: Session,
    lobby_id: uuid.UUID,
    *,
    now: datetime | None = None,
    actor_user_id: uuid.UUID | None = None,
) -> LobbyKey | None:
    """Consome a chave HELD do lobby; repetir não cria evento novo."""

    moment = ensure_utc(now or utcnow())
    key = session.scalars(
        select(LobbyKey)
        .where(
            LobbyKey.held_lobby_id == lobby_id,
            LobbyKey.status.in_(("HELD", "CONSUMED")),
        )
        .with_for_update()
    ).first()
    if key is None:
        return None
    if key.status == "CONSUMED":
        return key
    key.status = "CONSUMED"
    key.consumed_at = moment
    _event(
        session,
        key,
        "consumed",
        now=moment,
        lobby_id=lobby_id,
        actor_user_id=actor_user_id,
    )
    session.flush()
    return key


def release_for_lobby(
    session: Session,
    lobby_id: uuid.UUID,
    *,
    now: datetime | None = None,
    actor_user_id: uuid.UUID | None = None,
) -> LobbyKey | None:
    """Devolve a chave HELD ao cancelar antes do consumo.

    Chave já CONSUMED não é devolvida (questão aberta da ADR). Se a chave já
    venceu enquanto estava HELD, ela vira EXPIRED em vez de AVAILABLE.
    """

    moment = ensure_utc(now or utcnow())
    key = session.scalars(
        select(LobbyKey)
        .where(
            LobbyKey.held_lobby_id == lobby_id,
            LobbyKey.status == "HELD",
        )
        .with_for_update()
    ).first()
    if key is None:
        return None
    key.held_lobby_id = None
    if ensure_utc(key.expires_at) <= moment:
        key.status = "EXPIRED"
        _event(
            session,
            key,
            "expired",
            now=moment,
            lobby_id=lobby_id,
            actor_user_id=actor_user_id,
        )
    else:
        key.status = "AVAILABLE"
        _event(
            session,
            key,
            "released",
            now=moment,
            lobby_id=lobby_id,
            actor_user_id=actor_user_id,
        )
    session.flush()
    return key


def keys_for(session: Session, user_id: uuid.UUID) -> Sequence[LobbyKey]:
    return session.scalars(
        select(LobbyKey)
        .where(LobbyKey.user_id == user_id)
        .order_by(LobbyKey.granted_at.desc(), LobbyKey.id.desc())
    ).all()


def events_for(session: Session, user_id: uuid.UUID) -> Sequence[LobbyKeyEvent]:
    return session.scalars(
        select(LobbyKeyEvent)
        .join(LobbyKey, LobbyKey.id == LobbyKeyEvent.key_id)
        .where(LobbyKey.user_id == user_id)
        .order_by(LobbyKeyEvent.created_at.desc(), LobbyKeyEvent.id.desc())
    ).all()
