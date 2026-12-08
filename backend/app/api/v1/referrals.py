"""Código de indicação do próprio jogador (contrato de 08/12/2026)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.referrals import service
from app.modules.referrals.service import hash_installation

router = APIRouter(tags=["referral"])


class ReferralInviteeCounts(BaseModel):
    pending: int
    qualified: int
    rejected: int
    expired: int


class ReferralQuotaBucket(BaseModel):
    used: int
    limit: int


class ReferralQuota(BaseModel):
    month: ReferralQuotaBucket
    season: ReferralQuotaBucket


class ReferralResponse(BaseModel):
    code: str
    expires_at: datetime
    invitees: ReferralInviteeCounts
    keys_credited: int
    quota: ReferralQuota


@router.get("/me/referral", response_model=ReferralResponse)
def read_my_referral(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    installation_id: Annotated[
        str | None,
        Header(alias="X-Installation-Id", max_length=128),
    ] = None,
) -> ReferralResponse:
    """Só o código, os convidados e as chaves do chamador.

    Não existe parâmetro de conta; um token nunca devolve dados de outro
    jogador. A leitura pode rotacionar o código vencido (idempotente).
    """

    installed_hash = (
        hash_installation(installation_id, settings.phone_hash_secret.get_secret_value())
        if installation_id
        else None
    )
    result = service.overview(
        session,
        current.user_id,
        installation_hash=installed_hash,
    )
    session.commit()
    return ReferralResponse(
        code=result.code,
        expires_at=result.expires_at,
        invitees=ReferralInviteeCounts(
            pending=result.invitees.pending,
            qualified=result.invitees.qualified,
            rejected=result.invitees.rejected,
            expired=result.invitees.expired,
        ),
        keys_credited=result.keys_credited,
        quota=ReferralQuota(
            month=ReferralQuotaBucket(
                used=result.month_used,
                limit=result.month_limit,
            ),
            season=ReferralQuotaBucket(
                used=result.season_used,
                limit=result.season_limit,
            ),
        ),
    )


__all__ = ["router"]
