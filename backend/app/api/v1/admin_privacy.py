"""Administração de banimento e restrições anti-fuga (ADR 0091)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.api.v1.admin_reason import clean_reason
from app.api.v1.auth import get_session_service
from app.api.v1.privacy import get_privacy_service
from app.core.text import FreeText, OptionalFreeText
from app.infrastructure.database.dependency import get_session
from app.modules.identity.models import User
from app.modules.identity.sessions import AuthenticatedSession, SessionService
from app.modules.privacy.service import (
    InvalidBanExpiry,
    InvalidBanState,
    PrivacyService,
    PrivacyUserNotFound,
)

router = APIRouter(prefix="/admin", tags=["admin"])


class AdminBanRequest(BaseModel):
    reason: FreeText = Field(min_length=1, max_length=500)
    note: OptionalFreeText = Field(default=None, max_length=500)
    expires_at: datetime | None = None


class AdminReasonRequest(BaseModel):
    reason: FreeText = Field(min_length=1, max_length=500)


class AdminBanResponse(BaseModel):
    user_id: UUID
    status: str
    suspended_until: datetime | None
    restrictions_created: int
    active_restrictions: int
    sessions_revoked: int


class AdminUnbanResponse(BaseModel):
    user_id: UUID
    status: str
    suspended_until: datetime | None
    restrictions_revoked: int


class AdminRestrictionItem(BaseModel):
    id: UUID
    signal_type: str
    created_at: datetime
    revoked_at: datetime | None
    active: bool


class AdminRestrictionListResponse(BaseModel):
    user_id: UUID
    status: str
    suspended_until: datetime | None
    restrictions: list[AdminRestrictionItem]


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


def _ban_error(exc: Exception) -> HTTPException:
    if isinstance(exc, PrivacyUserNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "user_not_found")
    if isinstance(exc, InvalidBanExpiry):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_expiry")
    if isinstance(exc, InvalidBanState):
        return _error(status.HTTP_409_CONFLICT, "invalid_account_state")
    raise exc


@router.post("/users/{user_id}/ban", response_model=AdminBanResponse)
def ban_admin_user(
    user_id: UUID,
    payload: AdminBanRequest,
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
    privacy: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> AdminBanResponse:
    """Suspende a conta, revoga sessões e cria alvos para todos os sinais."""
    try:
        result = privacy.ban_user(
            user_id,
            reason=clean_reason(payload.reason),
            note=payload.note,
            expires_at=payload.expires_at,
            sessions=sessions,
            actor_user_id=admin.user_id,
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _ban_error(exc) from None
    return AdminBanResponse(
        user_id=result.user_id,
        status=result.status,
        suspended_until=result.suspended_until,
        restrictions_created=result.restrictions_created,
        active_restrictions=result.active_restrictions,
        sessions_revoked=result.sessions_revoked,
    )


@router.post("/users/{user_id}/unban", response_model=AdminUnbanResponse)
def unban_admin_user(
    user_id: UUID,
    payload: AdminReasonRequest,
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    privacy: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> AdminUnbanResponse:
    """Reativa a conta, limpa a suspensão e revoga os alvos ativos."""
    try:
        result = privacy.unban_user(
            user_id,
            reason=clean_reason(payload.reason),
            actor_user_id=admin.user_id,
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _ban_error(exc) from None
    return AdminUnbanResponse(
        user_id=result.user_id,
        status=result.status,
        suspended_until=result.suspended_until,
        restrictions_revoked=result.restrictions_revoked,
    )


@router.get("/users/{user_id}/restrictions", response_model=AdminRestrictionListResponse)
def list_admin_user_restrictions(
    user_id: UUID,
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    privacy: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> AdminRestrictionListResponse:
    """Lista tipo/histórico dos alvos, sem expor hash ou sinal em claro."""
    del admin
    user = session.get(User, user_id)
    if user is None:
        raise _error(status.HTTP_404_NOT_FOUND, "user_not_found")
    targets = privacy.list_restriction_targets(user_id)
    return AdminRestrictionListResponse(
        user_id=user_id,
        status=user.status,
        suspended_until=user.suspended_until,
        restrictions=[
            AdminRestrictionItem(
                id=item.id,
                signal_type=item.signal_type,
                created_at=item.created_at,
                revoked_at=item.revoked_at,
                active=item.revoked_at is None,
            )
            for item in targets
        ],
    )


__all__ = ["router"]
