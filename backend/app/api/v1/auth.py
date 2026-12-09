"""Endpoints de desafio e verificação de telefone (OTP)."""

from datetime import datetime
from functools import lru_cache
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth_guards import (
    require_phone_auth_enabled,
    require_phone_registration_allowed,
)
from app.core import request_context
from app.core.config import Settings, get_settings
from app.core.text import OptionalFreeText
from app.infrastructure.database.dependency import get_session
from app.modules.email.addresses import InvalidEmail, normalize_email
from app.modules.email.alerts import queue_security_alert
from app.modules.email.deliveries import EmailDeliveryService
from app.modules.email.models import UserEmail
from app.modules.identity.accounts import (
    AccountNotFound,
    AccountService,
    InvalidReceipt,
)
from app.modules.identity.accounts import (
    PhoneAlreadyRegistered as AccountPhoneAlreadyRegistered,
)
from app.modules.identity.clock import ensure_utc
from app.modules.identity.devices import DeviceNotFound, DeviceService
from app.modules.identity.events import (
    AUTH_DEVICE_REVOKED,
    AUTH_LOGIN_COMPLETED,
    AUTH_LOGOUT,
    AUTH_LOGOUT_ALL,
    AUTH_PHONE_CHANGE_COMPLETED,
    AUTH_PHONE_CHANGE_FAILED,
    AUTH_PHONE_CHANGE_REQUESTED,
    AUTH_REFRESH_GRACE_USED,
    AUTH_REFRESH_REUSE_DETECTED,
    AUTH_REFRESH_ROTATED,
    AUTH_REGISTRATION_COMPLETED,
    OTP_CHALLENGE_REQUESTED,
    OTP_CHALLENGE_VERIFIED,
    OTP_RATE_LIMITED,
    OTP_VERIFICATION_FAILED,
    PASSKEY_AUTHENTICATED,
    PASSKEY_AUTHENTICATION_STARTED,
    PASSKEY_FAILED,
    PASSKEY_RATE_LIMITED,
    PASSKEY_REGISTERED,
    PASSKEY_REGISTRATION_STARTED,
    PASSKEY_REVOKED,
    record_security_event,
)
from app.modules.identity.models import Device, PasskeyCredential, User
from app.modules.identity.otp import (
    AttemptsExceeded,
    ChallengePurpose,
    ExpiredChallenge,
    HourlyLimitReached,
    InvalidChallenge,
    InvalidCode,
    IpLimitReached,
    OtpPolicy,
    PhoneChallengeService,
    ResendTooSoon,
)
from app.modules.identity.passkeys import (
    InvalidPasskeyChallenge,
    PasskeyAlreadyRegistered,
    PasskeyNotFound,
    PasskeyRateLimited,
    PasskeyService,
    PasskeyUserNotFound,
    PasskeyVerificationFailed,
)
from app.modules.identity.phone import InvalidPhoneNumber, hash_ip
from app.modules.identity.phone_change import (
    InvalidPhoneChange,
    PhoneChangeService,
    PhoneUnchanged,
)
from app.modules.identity.phone_change import (
    PhoneAlreadyRegistered as PhoneChangePhoneAlreadyRegistered,
)
from app.modules.identity.sessions import (
    AuthenticatedSession,
    InvalidAccessToken,
    InvalidRefreshToken,
    IssuedTokens,
    RefreshRetryRequired,
    RefreshReuseDetected,
    SessionService,
)
from app.modules.identity.sms import RecordingSmsSender, SmsSender
from app.modules.privacy.service import AccountRestricted, PrivacyService
from app.modules.ratelimit.service import RateLimitExceeded, enforce
from app.modules.referrals import service as referral_service
from app.modules.referrals.service import (
    InvalidReferralCode,
    ReferralAlreadyUsed,
    ReferralExpired,
    hash_installation,
)

SIMULATED_SMS_ENVIRONMENTS = {"local", "test", "development", "ci"}
REFERRAL_REDEEM_SCOPE = "referral_redeem_ip"

router = APIRouter(prefix="/auth", tags=["auth"])


class ChallengeRequest(BaseModel):
    phone: str = Field(min_length=7, max_length=20)
    purpose: Literal["registration", "login"]


class ChallengeResponse(BaseModel):
    challenge_id: UUID
    expires_at: datetime
    resend_after_seconds: int


class VerifyRequest(BaseModel):
    code: str = Field(pattern=r"^\d{6}$")


class VerifyResponse(BaseModel):
    challenge_id: UUID
    purpose: ChallengePurpose
    verified_at: datetime
    receipt_expires_at: datetime


class ReceiptRequest(BaseModel):
    challenge_id: UUID
    device_name: OptionalFreeText = Field(default=None, max_length=80)
    platform: Literal["android", "ios", "web", "unknown"] = "unknown"
    referral_code: str | None = Field(default=None, max_length=20)
    installation_id: str | None = Field(default=None, max_length=128)


class UserSummary(BaseModel):
    id: UUID
    status: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    access_expires_at: datetime
    refresh_expires_at: datetime
    user: UserSummary


class ReferralStatusView(BaseModel):
    status: str
    reason_code: str | None = None


class RegistrationResponse(TokenResponse):
    referral: ReferralStatusView | None = None


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class PhoneChangeRequest(BaseModel):
    new_phone: str = Field(min_length=7, max_length=20)


class PhoneChangeConfirmRequest(BaseModel):
    challenge_id: UUID
    code: str = Field(pattern=r"^\d{6}$")


class PasskeyOptionsResponse(BaseModel):
    challenge_id: UUID
    public_key: dict[str, Any]
    expires_at: datetime


class PasskeyRegistrationVerifyRequest(BaseModel):
    challenge_id: UUID
    credential: dict[str, Any]
    name: OptionalFreeText = Field(default=None, max_length=80)


class PasskeyRegistrationResponse(BaseModel):
    credential_id: str
    name: str | None


class PasskeyAuthenticationVerifyRequest(BaseModel):
    challenge_id: UUID
    credential: dict[str, Any]
    email: str | None = Field(default=None, max_length=254)
    device_name: OptionalFreeText = Field(default=None, max_length=80)
    platform: Literal["android", "ios", "web", "unknown"] = "unknown"


class PasskeyAuthenticationOptionsRequest(BaseModel):
    """Dica opcional do cliente; não filtra credenciais antes da assinatura."""

    email: str | None = Field(default=None, max_length=254)


class DeviceSummary(BaseModel):
    id: UUID
    name: str | None
    platform: str
    created_at: datetime
    last_seen_at: datetime | None


class DeviceListResponse(BaseModel):
    devices: list[DeviceSummary]


class PasskeySummary(BaseModel):
    credential_id: str
    name: str | None
    created_at: datetime
    last_used_at: datetime | None


class PasskeyListResponse(BaseModel):
    credentials: list[PasskeySummary]


@lru_cache
def get_recording_sms_sender() -> RecordingSmsSender:
    """Adaptador simulado compartilhado no processo de desenvolvimento."""
    return RecordingSmsSender()


def get_sms_sender(settings: Annotated[Settings, Depends(get_settings)]) -> SmsSender:
    """Entrega SMS apenas por adaptador simulado; provedor real exige decisão."""
    if settings.environment.lower() not in SIMULATED_SMS_ENVIRONMENTS:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "sms_provider_unavailable"},
        )
    return get_recording_sms_sender()


def get_challenge_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    sender: Annotated[SmsSender, Depends(get_sms_sender)],
) -> PhoneChallengeService:
    policy = OtpPolicy(
        ttl_seconds=settings.otp_ttl_seconds,
        max_attempts=settings.otp_max_attempts,
        resend_cooldown_seconds=settings.otp_resend_cooldown_seconds,
        max_per_hour=settings.otp_max_per_hour,
        max_per_ip_per_hour=settings.otp_max_per_ip_per_hour,
        receipt_ttl_seconds=settings.otp_receipt_ttl_seconds,
        fixed_code=settings.dev_fixed_otp,
    )
    return PhoneChallengeService(
        session,
        sender,
        settings.phone_hash_secret.get_secret_value(),
        policy,
    )


def get_account_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountService:
    return AccountService(
        session,
        settings.otp_receipt_ttl_seconds,
        privacy=PrivacyService(
            session,
            secret=settings.phone_hash_secret.get_secret_value(),
        ),
    )


def get_session_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SessionService:
    return SessionService(
        session,
        settings.token_hash_secret.get_secret_value(),
        access_ttl_seconds=settings.access_token_ttl_seconds,
        refresh_absolute_ttl_days=settings.refresh_absolute_ttl_days,
        refresh_idle_ttl_days=settings.refresh_idle_ttl_days,
        refresh_reuse_grace_seconds=settings.refresh_reuse_grace_seconds,
    )


def get_phone_change_service(
    session: Annotated[Session, Depends(get_session)],
    challenges: Annotated[PhoneChallengeService, Depends(get_challenge_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PhoneChangeService:
    return PhoneChangeService(
        session,
        challenges,
        settings.phone_hash_secret.get_secret_value(),
    )


def get_passkey_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PasskeyService:
    return PasskeyService(
        session,
        rp_id=settings.webauthn_rp_id,
        rp_name=settings.webauthn_rp_name,
        origins=settings.webauthn_origins,
        challenge_ttl_seconds=settings.passkey_challenge_ttl_seconds,
        max_per_ip_per_hour=settings.passkey_max_per_ip_per_hour,
    )


def get_device_service(
    session: Annotated[Session, Depends(get_session)],
) -> DeviceService:
    return DeviceService(session)


def get_email_alerts_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> EmailDeliveryService:
    """Serviço de alertas; não envia nada por rede na request."""
    return EmailDeliveryService(
        session,
        provider=settings.email_provider,
        daily_budget=settings.email_daily_budget,
        secret=settings.phone_hash_secret.get_secret_value(),
        max_attempts=settings.email_max_delivery_attempts,
        bounce_threshold=settings.email_bounce_threshold,
    )


def _credential_matches_email(session: Session, user_id: UUID, email: str) -> bool:
    """Confere o e-mail depois da assinatura, sem revelá-lo antes."""
    try:
        normalized = normalize_email(email)
    except InvalidEmail:
        return False
    return (
        session.scalar(
            select(UserEmail.id)
            .where(
                UserEmail.user_id == user_id,
                UserEmail.email_normalized == normalized,
                UserEmail.released_at.is_(None),
            )
            .limit(1)
        )
        is not None
    )


def _bearer_token(
    authorization: Annotated[str | None, Header()] = None,
) -> str:
    if not authorization:
        raise _error(status.HTTP_401_UNAUTHORIZED, "invalid_token", www_authenticate=True)
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise _error(status.HTTP_401_UNAUTHORIZED, "invalid_token", www_authenticate=True)
    return token


def _bind_authenticated(request: Request, current: AuthenticatedSession) -> AuthenticatedSession:
    """Expõe o usuário ao middleware e ao contexto de logs."""
    request.state.user_id = current.user_id
    request_context.user_id_var.set(current.user_id)
    return current


def get_current_session(
    request: Request,
    token: Annotated[str, Depends(_bearer_token)],
    service: Annotated[SessionService, Depends(get_session_service)],
) -> AuthenticatedSession:
    try:
        return _bind_authenticated(request, service.authenticate(token))
    except InvalidAccessToken:
        raise _error(status.HTTP_401_UNAUTHORIZED, "invalid_token", www_authenticate=True) from None


def get_current_session_allow_suspended(
    request: Request,
    token: Annotated[str, Depends(_bearer_token)],
    service: Annotated[SessionService, Depends(get_session_service)],
) -> AuthenticatedSession:
    """Autentica a sessão mesmo com a conta suspensa, para contestar a medida."""
    try:
        return _bind_authenticated(request, service.authenticate(token, require_active=False))
    except InvalidAccessToken:
        raise _error(status.HTTP_401_UNAUTHORIZED, "invalid_token", www_authenticate=True) from None


def _token_response(tokens: IssuedTokens, user: UserSummary) -> TokenResponse:
    return TokenResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        access_expires_at=tokens.access_expires_at,
        refresh_expires_at=tokens.refresh_expires_at,
        user=user,
    )


def _registration_response(
    tokens: IssuedTokens,
    user: UserSummary,
    referral: ReferralStatusView | None,
) -> RegistrationResponse:
    base = _token_response(tokens, user)
    return RegistrationResponse(**base.model_dump(), referral=referral)


def _referral_attempt(
    session: Session,
    *,
    payload: ReceiptRequest,
    request: Request,
    settings: Settings,
    installation_id: str | None,
) -> tuple[str | None, str | None]:
    """Valida o código e aplica o rate limit antes de consumir o recibo.

    Retorna ``(código, hash da instalação)``. Erros do contrato sobem como
    ``HTTPException`` sem criar conta e sem consumir o recibo.
    """

    raw = (payload.referral_code or "").strip()
    if not raw:
        return None, None
    ip_hash = _ip_hash(request, settings)
    install_source = installation_id or payload.installation_id
    install_hash = (
        hash_installation(install_source, settings.phone_hash_secret.get_secret_value())
        if install_source
        else None
    )
    try:
        enforce(
            session,
            scope=REFERRAL_REDEEM_SCOPE,
            key=ip_hash or "unknown",
            limit=settings.referral_redeem_max_per_ip_per_hour,
            window_seconds=3_600,
        )
    except RateLimitExceeded as error:
        record_security_event(
            session,
            OTP_RATE_LIMITED,
            ip_hash=ip_hash,
            details={"operation": "referral_redeem", "reason": "ip_hourly"},
        )
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=error.retry_after_seconds,
        ) from None
    # Tentativas inválidas também precisam consumir o limite.
    session.commit()
    try:
        referral_service.resolve_code(session, raw)
    except InvalidReferralCode:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "invalid_referral_code",
        ) from None
    except ReferralExpired:
        raise _error(status.HTTP_409_CONFLICT, "referral_expired") from None
    return raw, install_hash


def _passkey_summary(item: PasskeyCredential) -> PasskeySummary:
    return PasskeySummary(
        credential_id=item.credential_id,
        name=item.name,
        created_at=ensure_utc(item.created_at),
        last_used_at=ensure_utc(item.last_used_at) if item.last_used_at else None,
    )


def _device_summary(item: Device) -> DeviceSummary:
    return DeviceSummary(
        id=item.id,
        name=item.name,
        platform=item.platform,
        created_at=ensure_utc(item.created_at),
        last_seen_at=ensure_utc(item.last_seen_at) if item.last_seen_at else None,
    )


def _issue_session(
    sessions: SessionService,
    devices: DeviceService,
    user_id: UUID,
    *,
    device_name: str | None,
    platform: str,
) -> IssuedTokens:
    device_id = None
    if device_name:
        device_id = devices.register(user_id, device_name, platform).id
    return sessions.issue(user_id, device_id=device_id)


def _request_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _ip_hash(request: Request, settings: Settings) -> str | None:
    ip = _request_ip(request)
    if ip is None:
        return None
    return hash_ip(ip, settings.phone_hash_secret.get_secret_value())


def _error(
    status_code: int,
    code: str,
    *,
    retry_after_seconds: int | None = None,
    www_authenticate: bool = False,
) -> HTTPException:
    headers: dict[str, str] = {}
    if retry_after_seconds is not None:
        headers["Retry-After"] = str(retry_after_seconds)
    if www_authenticate:
        headers["WWW-Authenticate"] = "Bearer"
    return HTTPException(
        status_code=status_code,
        detail={"code": code},
        headers=headers or None,
    )


@router.post(
    "/phone/challenges",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ChallengeResponse,
    dependencies=[Depends(require_phone_auth_enabled)],
)
def request_phone_challenge(
    payload: ChallengeRequest,
    request: Request,
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PhoneChallengeService, Depends(get_challenge_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ChallengeResponse:
    """Cria um desafio. A resposta não revela se o telefone já tem conta."""
    if payload.purpose == "registration":
        if settings.signup_mode == "closed":
            raise _error(status.HTTP_403_FORBIDDEN, "signup_closed")
        if not settings.allow_phone_registration:
            raise _error(status.HTTP_403_FORBIDDEN, "phone_registration_disabled")

    ip_hash = _ip_hash(request, settings)

    try:
        issued = service.request(
            payload.phone,
            ChallengePurpose(payload.purpose),
            request_ip=_request_ip(request),
        )
    except InvalidPhoneNumber:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_phone") from None
    except ResendTooSoon as error:
        record_security_event(
            session,
            OTP_RATE_LIMITED,
            ip_hash=ip_hash,
            details={"operation": "request", "reason": "resend"},
        )
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=error.retry_after_seconds,
        ) from None
    except (HourlyLimitReached, IpLimitReached):
        record_security_event(
            session,
            OTP_RATE_LIMITED,
            ip_hash=ip_hash,
            details={"operation": "request", "reason": "hourly"},
        )
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=60,
        ) from None

    record_security_event(
        session,
        OTP_CHALLENGE_REQUESTED,
        ip_hash=ip_hash,
        details={"purpose": payload.purpose},
    )
    session.commit()

    return ChallengeResponse(
        challenge_id=issued.challenge_id,
        expires_at=issued.expires_at,
        resend_after_seconds=issued.resend_after_seconds,
    )


@router.post(
    "/phone/challenges/{challenge_id}/verify",
    response_model=VerifyResponse,
    dependencies=[Depends(require_phone_auth_enabled)],
)
def verify_phone_challenge(
    challenge_id: UUID,
    payload: VerifyRequest,
    request: Request,
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PhoneChallengeService, Depends(get_challenge_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> VerifyResponse:
    """Valida o OTP e devolve um recibo de verificação de curta duração.

    O recibo é o próprio `challenge_id` consumido; o fluxo de conta/sessão deve
    checar `consumed_at` e a janela de validade antes de usá-lo.
    """
    ip_hash = _ip_hash(request, settings)

    try:
        verified = service.verify(challenge_id, payload.code)
    except InvalidChallenge:
        record_security_event(
            session,
            OTP_VERIFICATION_FAILED,
            ip_hash=ip_hash,
            details={"reason": "invalid"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_code_or_challenge") from None
    except ExpiredChallenge:
        record_security_event(
            session,
            OTP_VERIFICATION_FAILED,
            ip_hash=ip_hash,
            details={"reason": "expired"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_code_or_challenge") from None
    except AttemptsExceeded:
        record_security_event(
            session,
            OTP_VERIFICATION_FAILED,
            ip_hash=ip_hash,
            details={"reason": "attempts"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_code_or_challenge") from None
    except InvalidCode:
        record_security_event(
            session,
            OTP_VERIFICATION_FAILED,
            ip_hash=ip_hash,
            details={"reason": "code"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_code_or_challenge") from None

    record_security_event(
        session,
        OTP_CHALLENGE_VERIFIED,
        ip_hash=ip_hash,
        details={"purpose": verified.purpose.value},
    )
    session.commit()

    return VerifyResponse(
        challenge_id=verified.challenge_id,
        purpose=verified.purpose,
        verified_at=verified.verified_at,
        receipt_expires_at=verified.receipt_expires_at,
    )


@router.post(
    "/registration",
    status_code=status.HTTP_201_CREATED,
    response_model=RegistrationResponse,
    dependencies=[
        Depends(require_phone_auth_enabled),
        Depends(require_phone_registration_allowed),
    ],
)
def register_with_phone(
    payload: ReceiptRequest,
    request: Request,
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    accounts: Annotated[AccountService, Depends(get_account_service)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
    devices: Annotated[DeviceService, Depends(get_device_service)],
    installation_id: Annotated[
        str | None,
        Header(alias="X-Installation-Id", max_length=128),
    ] = None,
) -> RegistrationResponse:
    """Consome um recibo de registro e cria conta + sessão.

    ``referral_code`` é opcional e validado antes do recibo; autoindicação só
    rejeita o convite, sem bloquear a conta.
    """
    raw_code, install_hash = _referral_attempt(
        session,
        payload=payload,
        request=request,
        settings=settings,
        installation_id=installation_id,
    )
    install_source = installation_id or payload.installation_id
    privacy_install_hash = (
        hash_installation(install_source, settings.phone_hash_secret.get_secret_value())
        if install_source
        else None
    )
    try:
        user = accounts.register(
            payload.challenge_id,
            installation_hash=privacy_install_hash,
        )
    except AccountRestricted:
        session.rollback()
        raise _error(status.HTTP_403_FORBIDDEN, "account_restricted") from None
    except InvalidReceipt:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_receipt") from None
    except AccountPhoneAlreadyRegistered:
        raise _error(status.HTTP_409_CONFLICT, "phone_already_registered") from None

    referral_status: ReferralStatusView | None = None
    if raw_code is not None:
        try:
            invite = referral_service.create_invite(
                session,
                invitee_user_id=user.id,
                raw_code=raw_code,
                invitee_installation_hash=install_hash,
            )
        except ReferralAlreadyUsed:
            session.rollback()
            raise _error(status.HTTP_409_CONFLICT, "referral_already_used") from None
        except ReferralExpired:
            session.rollback()
            raise _error(status.HTTP_409_CONFLICT, "referral_expired") from None
        except InvalidReferralCode:
            session.rollback()
            raise _error(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "invalid_referral_code",
            ) from None
        referral_status = ReferralStatusView(
            status=invite.status.lower(),
            reason_code=invite.reason_code,
        )

    tokens = _issue_session(
        sessions,
        devices,
        user.id,
        device_name=payload.device_name,
        platform=payload.platform,
    )
    record_security_event(session, AUTH_REGISTRATION_COMPLETED, user_id=user.id)
    session.commit()

    return _registration_response(
        tokens,
        UserSummary(id=user.id, status=user.status),
        referral_status,
    )


@router.post("/login", response_model=TokenResponse)
def login_with_phone(
    payload: ReceiptRequest,
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    accounts: Annotated[AccountService, Depends(get_account_service)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
    devices: Annotated[DeviceService, Depends(get_device_service)],
    installation_id: Annotated[
        str | None,
        Header(alias="X-Installation-Id", max_length=128),
    ] = None,
) -> TokenResponse:
    """Consome um recibo de login e cria uma sessão para a conta existente."""
    install_source = installation_id or payload.installation_id
    installation_hash = (
        hash_installation(
            install_source,
            settings.phone_hash_secret.get_secret_value(),
        )
        if install_source
        else None
    )
    try:
        user = accounts.login(
            payload.challenge_id,
            installation_hash=installation_hash,
        )
    except AccountRestricted:
        session.rollback()
        raise _error(status.HTTP_403_FORBIDDEN, "account_restricted") from None
    except InvalidReceipt:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_receipt") from None
    except AccountNotFound:
        raise _error(status.HTTP_404_NOT_FOUND, "account_not_found") from None

    tokens = _issue_session(
        sessions,
        devices,
        user.id,
        device_name=payload.device_name,
        platform=payload.platform,
    )
    record_security_event(session, AUTH_LOGIN_COMPLETED, user_id=user.id)
    session.commit()

    return _token_response(tokens, UserSummary(id=user.id, status=user.status))


@router.post("/refresh", response_model=TokenResponse)
def refresh_tokens(
    payload: RefreshRequest,
    session: Annotated[Session, Depends(get_session)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
) -> TokenResponse:
    """Rotaciona o refresh; reutilização revoga a família da sessão."""
    try:
        tokens = sessions.rotate(payload.refresh_token)
    except RefreshRetryRequired as error:
        record_security_event(
            session,
            AUTH_REFRESH_GRACE_USED,
            user_id=error.user_id,
            details={"age_seconds": error.age_seconds},
        )
        session.commit()
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "refresh_retry_required",
            www_authenticate=True,
        ) from None
    except RefreshReuseDetected as error:
        record_security_event(
            session,
            AUTH_REFRESH_REUSE_DETECTED,
            user_id=error.user_id,
        )
        session.commit()
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "refresh_reuse_detected",
            www_authenticate=True,
        ) from None
    except InvalidRefreshToken:
        session.commit()
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "invalid_refresh_token",
            www_authenticate=True,
        ) from None

    user = session.get(User, tokens.user_id)
    if user is None or user.status not in {"active", "suspended"}:
        session.rollback()
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "invalid_refresh_token",
            www_authenticate=True,
        ) from None

    # A conta suspensa precisa de access token novo para consultar a própria
    # medida e recorrer. O token não abre as rotas comuns: elas exigem
    # User.status == "active"; apenas as duas rotas de contestação usam
    # get_current_session_allow_suspended.
    record_security_event(session, AUTH_REFRESH_ROTATED, user_id=user.id)
    session.commit()

    return _token_response(tokens, UserSummary(id=user.id, status=user.status))


@router.get("/me", response_model=UserSummary)
def me(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> UserSummary:
    """Retorna a conta da sessão autenticada."""
    user = session.get(User, current.user_id)
    if user is None or user.status != "active":
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "invalid_token",
            www_authenticate=True,
        )
    return UserSummary(id=user.id, status=user.status)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
) -> Response:
    """Revoga a sessão atual."""
    sessions.revoke_session(current.session_id)
    record_security_event(session, AUTH_LOGOUT, user_id=current.user_id)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/logout-all", status_code=status.HTTP_204_NO_CONTENT)
def logout_all(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
) -> Response:
    """Revoga todas as sessões ativas do usuário."""
    revoked = sessions.revoke_all(current.user_id)
    record_security_event(
        session,
        AUTH_LOGOUT_ALL,
        user_id=current.user_id,
        details={"sessions": revoked},
    )
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/phone-change/challenges",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ChallengeResponse,
)
def request_phone_change(
    payload: PhoneChangeRequest,
    request: Request,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PhoneChangeService, Depends(get_phone_change_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ChallengeResponse:
    """Cria desafio OTP no novo telefone de um usuário autenticado."""
    ip_hash = _ip_hash(request, settings)

    try:
        issued = service.request(
            current.user_id,
            payload.new_phone,
            request_ip=_request_ip(request),
        )
    except InvalidPhoneNumber:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_phone") from None
    except PhoneUnchanged:
        raise _error(status.HTTP_400_BAD_REQUEST, "phone_unchanged") from None
    except PhoneChangePhoneAlreadyRegistered:
        raise _error(status.HTTP_409_CONFLICT, "phone_already_registered") from None
    except ResendTooSoon as error:
        record_security_event(
            session,
            OTP_RATE_LIMITED,
            user_id=current.user_id,
            ip_hash=ip_hash,
            details={"operation": "phone_change", "reason": "resend"},
        )
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=error.retry_after_seconds,
        ) from None
    except (HourlyLimitReached, IpLimitReached):
        record_security_event(
            session,
            OTP_RATE_LIMITED,
            user_id=current.user_id,
            ip_hash=ip_hash,
            details={"operation": "phone_change", "reason": "hourly"},
        )
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=60,
        ) from None

    record_security_event(
        session,
        AUTH_PHONE_CHANGE_REQUESTED,
        user_id=current.user_id,
    )
    session.commit()

    return ChallengeResponse(
        challenge_id=issued.challenge_id,
        expires_at=issued.expires_at,
        resend_after_seconds=issued.resend_after_seconds,
    )


@router.post(
    "/phone-change",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_phone_auth_enabled)],
)
def confirm_phone_change(
    payload: PhoneChangeConfirmRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PhoneChangeService, Depends(get_phone_change_service)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
) -> Response:
    """Verifica o OTP, troca o telefone e revoga todas as sessões."""
    try:
        service.confirm(current.user_id, payload.challenge_id, payload.code)
    except (
        InvalidPhoneChange,
        InvalidChallenge,
        ExpiredChallenge,
        AttemptsExceeded,
        InvalidCode,
    ):
        record_security_event(
            session,
            AUTH_PHONE_CHANGE_FAILED,
            user_id=current.user_id,
            details={"reason": "invalid"},
        )
        session.commit()
        raise _error(
            status.HTTP_400_BAD_REQUEST,
            "invalid_phone_change",
        ) from None
    except PhoneUnchanged:
        session.rollback()
        raise _error(status.HTTP_400_BAD_REQUEST, "phone_unchanged") from None
    except PhoneChangePhoneAlreadyRegistered:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "phone_already_registered") from None

    sessions.revoke_all(current.user_id, reason="phone_change")
    record_security_event(
        session,
        AUTH_PHONE_CHANGE_COMPLETED,
        user_id=current.user_id,
    )
    session.commit()

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/passkeys/registration/options",
    response_model=PasskeyOptionsResponse,
)
def passkey_registration_options(
    http_request: Request,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PasskeyService, Depends(get_passkey_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PasskeyOptionsResponse:
    """Gera opções para adicionar uma passkey à conta autenticada."""
    try:
        options = service.begin_registration(
            current.user_id,
            request_ip_hash=_ip_hash(http_request, settings),
        )
    except PasskeyRateLimited:
        record_security_event(
            session,
            PASSKEY_RATE_LIMITED,
            user_id=current.user_id,
        )
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=60,
        ) from None
    except PasskeyUserNotFound:
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "invalid_token",
            www_authenticate=True,
        ) from None

    record_security_event(
        session,
        PASSKEY_REGISTRATION_STARTED,
        user_id=current.user_id,
    )
    session.commit()

    return PasskeyOptionsResponse(
        challenge_id=options.challenge_id,
        public_key=options.public_key,
        expires_at=options.expires_at,
    )


@router.post(
    "/passkeys/registration/verify",
    status_code=status.HTTP_201_CREATED,
    response_model=PasskeyRegistrationResponse,
)
def passkey_registration_verify(
    payload: PasskeyRegistrationVerifyRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PasskeyService, Depends(get_passkey_service)],
    alerts: Annotated[EmailDeliveryService, Depends(get_email_alerts_service)],
) -> PasskeyRegistrationResponse:
    """Verifica a atestação e adiciona a credencial."""
    try:
        result = service.finish_registration(
            current.user_id,
            payload.challenge_id,
            payload.credential,
            name=payload.name,
        )
    except (InvalidPasskeyChallenge, PasskeyVerificationFailed, PasskeyUserNotFound):
        record_security_event(
            session,
            PASSKEY_FAILED,
            user_id=current.user_id,
            details={"operation": "registration"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_passkey") from None
    except PasskeyAlreadyRegistered:
        session.rollback()
        raise _error(
            status.HTTP_409_CONFLICT,
            "passkey_already_registered",
        ) from None

    queue_security_alert(
        session,
        alerts,
        user_id=current.user_id,
        reference=f"passkey:{result.credential_id}",
        device_label=payload.name,
    )
    record_security_event(
        session,
        PASSKEY_REGISTERED,
        user_id=current.user_id,
    )
    session.commit()

    return PasskeyRegistrationResponse(
        credential_id=result.credential_id,
        name=result.name,
    )


@router.post(
    "/passkeys/authentication/options",
    response_model=PasskeyOptionsResponse,
)
def passkey_authentication_options(
    http_request: Request,
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PasskeyService, Depends(get_passkey_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    payload: PasskeyAuthenticationOptionsRequest | None = None,
) -> PasskeyOptionsResponse:
    """Gera opções de login por passkey sem enumerar contas.

    O e-mail informado é apenas uma dica do cliente: ele NÃO filtra
    ``allowCredentials`` antes da assinatura, porque isso revelaria a
    existência da conta. A descoberta usa a credencial residente; o vínculo do
    e-mail é conferido somente depois da verificação da assinatura.
    """
    try:
        options = service.begin_authentication(
            request_ip_hash=_ip_hash(http_request, settings),
        )
    except PasskeyRateLimited:
        record_security_event(session, PASSKEY_RATE_LIMITED)
        session.commit()
        raise _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            retry_after_seconds=60,
        ) from None

    record_security_event(session, PASSKEY_AUTHENTICATION_STARTED)
    session.commit()

    return PasskeyOptionsResponse(
        challenge_id=options.challenge_id,
        public_key=options.public_key,
        expires_at=options.expires_at,
    )


@router.post(
    "/passkeys/authentication/verify",
    response_model=TokenResponse,
)
def passkey_authentication_verify(
    payload: PasskeyAuthenticationVerifyRequest,
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    service: Annotated[PasskeyService, Depends(get_passkey_service)],
    sessions: Annotated[SessionService, Depends(get_session_service)],
    devices: Annotated[DeviceService, Depends(get_device_service)],
    installation_id: Annotated[
        str | None,
        Header(alias="X-Installation-Id", max_length=128),
    ] = None,
) -> TokenResponse:
    """Verifica a asserção e emite uma sessão para a conta da credencial."""
    installation_hash = (
        hash_installation(
            installation_id,
            settings.phone_hash_secret.get_secret_value(),
        )
        if installation_id
        else None
    )
    privacy = PrivacyService(
        session,
        secret=settings.phone_hash_secret.get_secret_value(),
    )
    try:
        privacy.assert_installation_not_restricted(installation_hash)
        authenticated = service.finish_authentication(
            payload.challenge_id,
            payload.credential,
        )
    except AccountRestricted:
        session.rollback()
        raise _error(status.HTTP_403_FORBIDDEN, "account_restricted") from None
    except PasskeyUserNotFound:
        session.rollback()
        raise _error(status.HTTP_403_FORBIDDEN, "account_restricted") from None
    except (
        InvalidPasskeyChallenge,
        PasskeyVerificationFailed,
        PasskeyNotFound,
    ):
        record_security_event(
            session,
            PASSKEY_FAILED,
            details={"operation": "authentication"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_passkey") from None

    if payload.email and not _credential_matches_email(
        session, authenticated.user_id, payload.email
    ):
        record_security_event(
            session,
            PASSKEY_FAILED,
            details={"operation": "authentication", "reason": "email_mismatch"},
        )
        session.commit()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_passkey") from None

    user = session.get(User, authenticated.user_id)
    if user is None or user.status != "active":
        session.rollback()
        raise _error(
            status.HTTP_401_UNAUTHORIZED,
            "invalid_passkey",
            www_authenticate=True,
        )

    privacy.record_installation(user.id, installation_hash)
    tokens = _issue_session(
        sessions,
        devices,
        user.id,
        device_name=payload.device_name,
        platform=payload.platform,
    )
    record_security_event(session, PASSKEY_AUTHENTICATED, user_id=user.id)
    session.commit()

    return _token_response(tokens, UserSummary(id=user.id, status=user.status))


@router.get("/passkeys", response_model=PasskeyListResponse)
def list_passkeys(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    service: Annotated[PasskeyService, Depends(get_passkey_service)],
) -> PasskeyListResponse:
    """Lista as credenciais ativas da conta autenticada."""
    return PasskeyListResponse(
        credentials=[_passkey_summary(item) for item in service.list_credentials(current.user_id)]
    )


@router.delete("/passkeys/{credential_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_passkey(
    credential_id: str,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[PasskeyService, Depends(get_passkey_service)],
) -> Response:
    """Revoga uma credencial da própria conta."""
    try:
        service.revoke_credential(current.user_id, credential_id)
    except PasskeyNotFound:
        raise _error(status.HTTP_404_NOT_FOUND, "passkey_not_found") from None

    record_security_event(
        session,
        PASSKEY_REVOKED,
        user_id=current.user_id,
    )
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/devices", response_model=DeviceListResponse)
def list_devices(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    service: Annotated[DeviceService, Depends(get_device_service)],
) -> DeviceListResponse:
    """Lista os dispositivos ativos da conta."""
    return DeviceListResponse(
        devices=[_device_summary(item) for item in service.list(current.user_id)]
    )


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_device(
    device_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[DeviceService, Depends(get_device_service)],
) -> Response:
    """Revoga um dispositivo e todas as sessões vinculadas a ele."""
    try:
        service.revoke(current.user_id, device_id)
    except DeviceNotFound:
        raise _error(status.HTTP_404_NOT_FOUND, "device_not_found") from None

    record_security_event(
        session,
        AUTH_DEVICE_REVOKED,
        user_id=current.user_id,
    )
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
