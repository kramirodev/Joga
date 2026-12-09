"""LGPD do jogador: exportação e apagamento dos próprios dados (ADR 0091)."""

from __future__ import annotations

from datetime import datetime, time
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.auth import (
    get_current_session,
    get_current_session_allow_suspended,
    get_session_service,
)
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.identity.sessions import AuthenticatedSession, SessionService
from app.modules.privacy.account_data import (
    AccountDataService,
    InvalidConfirmation,
)
from app.modules.privacy.service import (
    AccountRestricted,
    PrivacyService,
    PrivacyUserNotFound,
)

router = APIRouter(prefix="/me/privacy", tags=["privacy"])


class PrivacyProfileView(BaseModel):
    display_name: str | None
    bio: str | None
    theme_id: str | None


class PrivacyEmailView(BaseModel):
    email: str
    verified_at: datetime | None
    is_primary: bool
    released_at: datetime | None


class PrivacyPhoneView(BaseModel):
    # O número não é reversível: o banco guarda apenas HMAC.
    present: bool
    verified_at: datetime | None
    is_primary: bool
    released_at: datetime | None


class PrivacyRegionView(BaseModel):
    source: str
    cep: str | None
    city: str | None
    state: str | None
    radius_km: int
    updated_at: datetime


class PrivacySportView(BaseModel):
    sport_id: UUID
    sport: str
    format_id: UUID
    format: str
    level: str
    court_preference: str


class PrivacyAvailabilityView(BaseModel):
    weekday: int
    start_time: time
    end_time: time
    timezone: str


class PrivacyLobbyRef(BaseModel):
    id: UUID
    status: str
    scheduled_start_at: datetime


class PrivacyMatchRef(BaseModel):
    id: UUID
    state: str
    scheduled_start_at: datetime


class PrivacyBookingRef(BaseModel):
    id: UUID
    status: str
    starts_at: datetime
    ends_at: datetime
    total_cents: int


class PrivacyPaymentRef(BaseModel):
    id: UUID
    kind: str
    amount_cents: int
    status: str | None
    created_at: datetime


class PrivacyTicketLotRef(BaseModel):
    id: UUID
    source: str
    original_amount: int
    remaining: int
    created_at: datetime
    expires_at: datetime | None


class PrivacyTicketLedgerRef(BaseModel):
    id: UUID
    amount: int
    source: str
    ref_type: str
    created_at: datetime


class PrivacyHistoryView(BaseModel):
    lobbies: list[PrivacyLobbyRef]
    matches: list[PrivacyMatchRef]
    bookings: list[PrivacyBookingRef]
    payments: list[PrivacyPaymentRef]
    ticket_lots: list[PrivacyTicketLotRef]
    ticket_ledger: list[PrivacyTicketLedgerRef]


class PrivacyExportResponse(BaseModel):
    user_id: UUID
    status: str
    tag: str
    created_at: datetime
    profile: PrivacyProfileView | None
    emails: list[PrivacyEmailView]
    phones: list[PrivacyPhoneView]
    region: PrivacyRegionView | None
    sports: list[PrivacySportView]
    availability: list[PrivacyAvailabilityView]
    history: PrivacyHistoryView


class DeleteAccountRequest(BaseModel):
    confirm: str = Field(default="", max_length=20)


class DeleteAccountResponse(BaseModel):
    status: str
    emails_removed: int
    phones_removed: int
    passwords_removed: int
    passkeys_removed: int
    sports_removed: int
    availability_removed: int
    region_removed: int
    sessions_revoked: int


def get_privacy_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PrivacyService:
    return PrivacyService(
        session,
        secret=settings.phone_hash_secret.get_secret_value(),
    )


def _account_data_service(
    session: Session,
    privacy: PrivacyService,
) -> AccountDataService:
    return AccountDataService(session, privacy)


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


@router.get("/export", response_model=PrivacyExportResponse)
def export_my_data(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    privacy: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> PrivacyExportResponse:
    """Exporta somente os dados pessoais e referências do próprio titular."""
    service = _account_data_service(session, privacy)
    try:
        payload = service.export_account(current.user_id)
    except PrivacyUserNotFound:
        raise _error(status.HTTP_404_NOT_FOUND, "user_not_found") from None
    return PrivacyExportResponse.model_validate(payload)


@router.post("/delete", response_model=DeleteAccountResponse)
def delete_my_account(
    payload: DeleteAccountRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session_allow_suspended)],
    session: Annotated[Session, Depends(get_session)],
    privacy: Annotated[PrivacyService, Depends(get_privacy_service)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
) -> DeleteAccountResponse:
    """Apaga contato, preferências e credenciais; preserva o histórico.

    Conta suspensa ou com sinal de restrição ativo recebe ``403
    account_restricted``. A confirmação é literal: ``{"confirm":"APAGAR"}``.
    """
    if payload.confirm != "APAGAR":
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_confirmation")
    service = _account_data_service(session, privacy)
    try:
        result = service.delete_account(
            current.user_id,
            sessions=sessions,
            confirm=payload.confirm,
        )
    except InvalidConfirmation:
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_confirmation") from None
    except AccountRestricted:
        session.rollback()
        raise _error(status.HTTP_403_FORBIDDEN, "account_restricted") from None
    except PrivacyUserNotFound:
        raise _error(status.HTTP_404_NOT_FOUND, "user_not_found") from None
    session.commit()
    return DeleteAccountResponse(
        status=result.status,
        emails_removed=result.emails_removed,
        phones_removed=result.phones_removed,
        passwords_removed=result.passwords_removed,
        passkeys_removed=result.passkeys_removed,
        sports_removed=result.sports_removed,
        availability_removed=result.availability_removed,
        region_removed=result.region_removed,
        sessions_revoked=result.sessions_revoked,
    )


__all__ = ["router"]
