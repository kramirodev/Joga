"""Regras de persistência do avatar enviado pelo jogador."""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.modules.avatar.models import UserAvatar
from app.modules.avatar.moderation import (
    AvatarModerationUnavailable,
    AvatarRejected,
    ImageModerator,
)
from app.modules.avatar.photos import InvalidAvatarImage, process_avatar
from app.modules.identity.audit import record_audit
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.venues.storage import PhotoNotFound, PhotoStorage, PhotoStorageError

UPLOAD_SOURCE = "upload"
AVATAR_CHANGE_COOLDOWN = "avatar_change_cooldown"


class AvatarError(Exception):
    """Erro base de avatar."""


class AvatarStorageUnavailable(AvatarError):
    """Falha no storage privado de avatar."""


class AvatarChangeCooldown(AvatarError):
    """Troca de foto antes do intervalo mínimo configurado."""

    code = AVATAR_CHANGE_COOLDOWN

    def __init__(self, *, retry_at: datetime, retry_after_seconds: int) -> None:
        super().__init__("troca de avatar em cooldown")
        self.retry_at = retry_at
        self.retry_after_seconds = retry_after_seconds


@dataclass(frozen=True)
class AvatarView:
    user_id: uuid.UUID
    source: str
    storage_key: str | None
    content_type: str | None
    size_bytes: int | None
    width: int | None
    height: int | None
    updated_at: datetime


def _view(row: UserAvatar) -> AvatarView:
    return AvatarView(
        user_id=row.user_id,
        source=row.source,
        storage_key=row.storage_key,
        content_type=row.content_type,
        size_bytes=row.size_bytes,
        width=row.width,
        height=row.height,
        updated_at=row.updated_at,
    )


def get_avatar(session: Session, user_id: uuid.UUID) -> AvatarView | None:
    row = session.get(UserAvatar, user_id)
    return _view(row) if row is not None else None


def _reject_change_during_cooldown(
    session: Session,
    *,
    user_id: uuid.UUID,
    row: UserAvatar | None,
    cooldown_days: int,
    moment: datetime,
) -> None:
    """Recusa troca de foto dentro da janela; primeiro avatar é livre.

    Só há cooldown para quem já tem foto publicada (``storage_key`` não nulo).
    Linha de preset, linha ausente ou ``updated_at`` fora da janela passam. A
    auditoria é registrada aqui para que o chamador persista a recusa.
    """

    if cooldown_days <= 0 or row is None or row.storage_key is None:
        return
    retry_at = ensure_utc(row.updated_at) + timedelta(days=cooldown_days)
    if retry_at <= moment:
        return
    retry_after_seconds = max(1, math.ceil((retry_at - moment).total_seconds()))
    record_audit(
        session,
        actor_user_id=user_id,
        action="avatar.upload",
        resource_type="user_avatar",
        resource_id=user_id,
        details={"outcome": "rate_limited", "code": AVATAR_CHANGE_COOLDOWN},
    )
    raise AvatarChangeCooldown(
        retry_at=retry_at,
        retry_after_seconds=retry_after_seconds,
    )


def upload_avatar(
    session: Session,
    *,
    user_id: uuid.UUID,
    raw: bytes,
    storage: PhotoStorage,
    moderator: ImageModerator,
    max_bytes: int,
    max_pixels: int,
    cooldown_days: int = 0,
    now: datetime | None = None,
) -> AvatarView:
    """Valida, modera, grava e substitui o avatar anterior.

    A ordem é deliberada: cooldown antes de decodificar a imagem, reencode antes
    da moderação (o provedor vê os bytes exatos que seriam publicados),
    moderação antes do storage e storage antes do banco. Reprovação, cooldown ou
    falha da moderação não grava arquivo nem linha. O chamador é responsável
    pelo commit/rollback.
    """

    moment = ensure_utc(now or utcnow())
    row = session.get(UserAvatar, user_id)
    old_key = row.storage_key if row is not None else None

    _reject_change_during_cooldown(
        session,
        user_id=user_id,
        row=row,
        cooldown_days=cooldown_days,
        moment=moment,
    )

    try:
        processed = process_avatar(raw, max_bytes=max_bytes, max_pixels=max_pixels)
    except InvalidAvatarImage:
        record_audit(
            session,
            actor_user_id=user_id,
            action="avatar.upload",
            resource_type="user_avatar",
            resource_id=user_id,
            details={"outcome": "error", "code": "invalid_avatar_image"},
        )
        raise

    try:
        moderator.review(processed.data)
    except AvatarRejected as exc:
        record_audit(
            session,
            actor_user_id=user_id,
            action="avatar.upload",
            resource_type="user_avatar",
            resource_id=user_id,
            details={"outcome": "rejected", "code": exc.code},
        )
        raise
    except AvatarModerationUnavailable as exc:
        record_audit(
            session,
            actor_user_id=user_id,
            action="avatar.upload",
            resource_type="user_avatar",
            resource_id=user_id,
            details={"outcome": "error", "code": exc.code},
        )
        raise

    try:
        new_key = storage.save(processed.data)
    except PhotoStorageError as exc:
        record_audit(
            session,
            actor_user_id=user_id,
            action="avatar.upload",
            resource_type="user_avatar",
            resource_id=user_id,
            details={
                "outcome": "error",
                "code": "avatar_storage_unavailable",
            },
        )
        raise AvatarStorageUnavailable from exc

    try:
        if row is None:
            row = UserAvatar(user_id=user_id)
            session.add(row)
        row.source = UPLOAD_SOURCE
        row.storage_key = new_key
        row.content_type = processed.content_type
        row.size_bytes = len(processed.data)
        row.width = processed.width
        row.height = processed.height
        row.updated_at = moment
        session.flush()
    except Exception:
        try:
            storage.delete(new_key)
        except PhotoStorageError:
            pass
        raise

    if old_key is not None and old_key != new_key:
        try:
            storage.delete(old_key)
        except PhotoStorageError:
            # A linha nova é a fonte da verdade; um objeto órfão é preferível a
            # falhar o upload já persistido. A limpeza pode ser repetida.
            pass

    record_audit(
        session,
        actor_user_id=user_id,
        action="avatar.upload",
        resource_type="user_avatar",
        resource_id=user_id,
        details={
            "outcome": "success",
            "width": processed.width,
            "height": processed.height,
            "size_bytes": len(processed.data),
        },
    )
    session.flush()
    return _view(row)


def read_avatar_content(
    session: Session,
    *,
    user_id: uuid.UUID,
    storage: PhotoStorage,
) -> tuple[bytes, str] | None:
    """Conteúdo do avatar, ou ``None`` quando não existe foto persistida."""

    row = session.get(UserAvatar, user_id)
    if row is None or row.storage_key is None:
        return None
    try:
        data = storage.read(row.storage_key)
    except PhotoNotFound:
        return None
    except PhotoStorageError as exc:
        raise AvatarStorageUnavailable from exc
    return data, row.content_type or "image/jpeg"


__all__ = [
    "AVATAR_CHANGE_COOLDOWN",
    "AvatarChangeCooldown",
    "AvatarError",
    "AvatarStorageUnavailable",
    "AvatarView",
    "UPLOAD_SOURCE",
    "get_avatar",
    "read_avatar_content",
    "upload_avatar",
]
