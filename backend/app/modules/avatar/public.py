"""Contrato público do avatar para os payloads que listam pessoas.

A rota de conteúdo é autenticada: o app envia o token no header da imagem. Por
isso o payload expõe sempre o caminho relativo do backend, nunca a URL assinada
da CDN do Instagram (ADR 0073).
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.avatar.models import UserAvatar

PUBLIC_AVATAR_URL = "/api/v1/users/{user_id}/avatar/content"


def avatar_urls_for(session: Session, user_ids: Iterable[UUID]) -> dict[UUID, str]:
    """URLs públicas dos jogadores que têm foto, em uma única consulta."""

    unique_ids = set(user_ids)
    if not unique_ids:
        return {}
    with_avatar = session.scalars(
        select(UserAvatar.user_id).where(
            UserAvatar.user_id.in_(unique_ids),
            UserAvatar.storage_key.is_not(None),
        )
    ).all()
    return {user_id: PUBLIC_AVATAR_URL.format(user_id=user_id) for user_id in with_avatar}


def avatar_url_for(session: Session, user_id: UUID) -> str | None:
    """URL pública do avatar de um jogador, ou ``None`` quando não há foto."""

    return avatar_urls_for(session, [user_id]).get(user_id)
