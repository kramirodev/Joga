"""Endpoints do avatar do jogador."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Response,
    UploadFile,
    status,
)
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.avatar.moderation import (
    AvatarModerationUnavailable,
    AvatarRejected,
    ImageModerator,
    moderator_from_settings,
)
from app.modules.avatar.photos import InvalidAvatarImage
from app.modules.avatar.public import PUBLIC_AVATAR_URL
from app.modules.avatar.service import (
    AvatarChangeCooldown,
    AvatarStorageUnavailable,
    AvatarView,
    get_avatar,
    read_avatar_content,
    upload_avatar,
)
from app.modules.avatar.storage import get_avatar_storage
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.venues.storage import PhotoStorage

router = APIRouter(tags=["avatar"])

AVATAR_CACHE_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": 'inline; filename="avatar.jpg"',
}


class AvatarUploadResponse(BaseModel):
    source: Literal["upload"]
    avatar_url: str
    width: int
    height: int
    size_bytes: int


class AvatarMetadataResponse(BaseModel):
    source: str | None
    avatar_url: str | None
    width: int | None
    height: int | None
    size_bytes: int | None
    updated_at: datetime | None


def get_avatar_moderator(
    settings: Annotated[Settings, Depends(get_settings)],
) -> ImageModerator:
    """Moderação obrigatória; sem configuração o uso falha fechado."""

    return moderator_from_settings(settings)


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


def _cooldown_error(exc: AvatarChangeCooldown) -> HTTPException:
    """Resposta única para troca de foto dentro da janela."""

    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail={
            "code": exc.code,
            "retry_at": exc.retry_at.isoformat(),
        },
        headers={"Retry-After": str(exc.retry_after_seconds)},
    )


def _avatar_url(view: AvatarView) -> str | None:
    if view.storage_key is None:
        return None
    return "/api/v1/me/avatar/content"


@router.post("/me/avatar", response_model=AvatarUploadResponse)
async def upload_my_avatar(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    storage: Annotated[PhotoStorage, Depends(get_avatar_storage)],
    moderator: Annotated[ImageModerator, Depends(get_avatar_moderator)],
    file: Annotated[UploadFile, File()],
) -> AvatarUploadResponse:
    """Foto enviada pelo próprio jogador, moderada antes de qualquer gravação.

    Falha fechada: sem flag, sem moderação ou com arquivo inválido nada é
    publicado. A resposta aponta para a rota interna autenticada, nunca para o
    bucket de objetos.
    """

    if not settings.avatar_upload_enabled:
        # Sem rede, sem ler o arquivo e sem revelar configuração.
        raise _error(status.HTTP_404_NOT_FOUND, "avatar_upload_disabled")

    raw = await file.read(settings.avatar_upload_max_bytes + 1)
    if len(raw) > settings.avatar_upload_max_bytes:
        raise _error(status.HTTP_413_CONTENT_TOO_LARGE, "avatar_too_large")

    try:
        view = upload_avatar(
            session,
            user_id=current.user_id,
            raw=raw,
            storage=storage,
            moderator=moderator,
            max_bytes=settings.avatar_upload_max_bytes,
            max_pixels=settings.avatar_upload_max_pixels,
            cooldown_days=settings.avatar_change_cooldown_days,
        )
        session.commit()
    except AvatarChangeCooldown as exc:
        # A auditoria da recusa é persistida; nada foi decodificado nem enviado
        # ao provedor de moderação.
        session.commit()
        raise _cooldown_error(exc) from None
    except InvalidAvatarImage:
        # A auditoria da recusa é persistida; nenhum arquivo é gravado.
        session.commit()
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "invalid_avatar_image",
        ) from None
    except AvatarRejected:
        session.commit()
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "avatar_rejected",
        ) from None
    except AvatarModerationUnavailable:
        session.commit()
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "avatar_moderation_unavailable",
        ) from None
    except AvatarStorageUnavailable:
        session.commit()
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "avatar_storage_unavailable",
        ) from None

    return AvatarUploadResponse(
        source="upload",
        avatar_url=PUBLIC_AVATAR_URL.format(user_id=current.user_id),
        width=view.width or 0,
        height=view.height or 0,
        size_bytes=view.size_bytes or 0,
    )


@router.get("/me/avatar", response_model=AvatarMetadataResponse)
def read_my_avatar(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> AvatarMetadataResponse:
    """Metadados do avatar; nunca expõe a chave nem a URL do bucket."""

    view = get_avatar(session, current.user_id)
    if view is None:
        return AvatarMetadataResponse(
            source=None,
            avatar_url=None,
            width=None,
            height=None,
            size_bytes=None,
            updated_at=None,
        )
    return AvatarMetadataResponse(
        source=view.source,
        avatar_url=_avatar_url(view),
        width=view.width,
        height=view.height,
        size_bytes=view.size_bytes,
        updated_at=view.updated_at,
    )


@router.get("/me/avatar/content")
def read_my_avatar_content(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    storage: Annotated[PhotoStorage, Depends(get_avatar_storage)],
) -> Response:
    return _avatar_response(session, current.user_id, storage)


@router.get("/users/{user_id}/avatar/content")
def read_user_avatar_content(
    user_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    storage: Annotated[PhotoStorage, Depends(get_avatar_storage)],
) -> Response:
    """Foto de outro jogador, autenticado e sem qualquer outro dado pessoal."""

    return _avatar_response(session, user_id, storage)


def _avatar_response(session: Session, user_id: UUID, storage: PhotoStorage) -> Response:
    try:
        result = read_avatar_content(session, user_id=user_id, storage=storage)
    except AvatarStorageUnavailable:
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "avatar_storage_unavailable",
        ) from None
    if result is None:
        raise _error(status.HTTP_404_NOT_FOUND, "avatar_not_found")
    data, content_type = result
    return Response(
        content=data,
        media_type=content_type,
        headers=AVATAR_CACHE_HEADERS,
    )
