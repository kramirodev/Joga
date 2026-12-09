"""Bootstrap autenticado da home em um único round trip (Fase 3.5).

Contrato versionado (``schema_version=1``) que agrega perfil, resumo da
carteira, progresso, chaves de lobby, Passe de Elite, fila/partida atual e
contador de notificações. Cada bloco é montado pelas mesmas funções de domínio
dos endpoints individuais -- nenhuma regra é recalculada aqui.

Decisões explícitas:

- **Somente o próprio jogador**: o usuário vem do token; não existe parâmetro
  de id. Não há dado de terceiros nem PII além do que ``GET /me/profile`` já
  devolve ao próprio usuário.
- **Tolerância por bloco**: uma falha isolada vira ``available=false`` com um
  código estável (``unavailable`` ou ``season_not_found``); o resto responde.
  O erro original é apenas logado por tipo, sem mensagem nem PII.
- **Cache**: a resposta herda ``Cache-Control: no-store`` do middleware de
  observabilidade, que sobrescreve headers de rota. Como o payload é por
  usuário, nenhum cache compartilhado pode retê-lo. Optamos por não afrouxar
  para ``private, max-age`` justamente para manter essa garantia global.
- **Execução**: em PostgreSQL os blocos independentes rodam em sessões
  próprias, em paralelo, cada uma com sua transação. Em SQLite (testes) o bind
  é uma única conexão compartilhada, então os blocos rodam em sequência: a
  paralelização real exigiria conexões independentes, que o pool de teste não
  oferece. Nenhum bloco confirma transação; efeitos de leitura preguiçosa
  (expiração de chave) valem só para esta resposta.

O ganho de rede é uma chamada em vez de sete; o número de consultas ao banco
fica próximo da soma dos blocos porque as regras são as mesmas dos endpoints
atuais. Cada bloco usa consultas em lote (sem N+1 por item).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.api.v1.matchmaking import (
    QueueEntryResponse,
    build_matchmaking_service,
    queue_state_view,
)
from app.api.v1.profile import ProfileResponse, profile_response
from app.api.v1.progress import ProgressView, SeasonView, StreakView, build_progress
from app.api.v1.season_pass import SeasonPassStateView, season_pass_view
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.lobby_keys.service import balance as lobby_key_balance
from app.modules.notifications.service import NotificationService
from app.modules.privacy.service import PrivacyService
from app.modules.profile.cep import CepLocation
from app.modules.profile.service import ProfileService
from app.modules.season.service import list_badges
from app.modules.tickets.service import get_balance, list_lots

router = APIRouter(prefix="/me", tags=["bootstrap"])

logger = logging.getLogger("joga.bootstrap.api")

BLOCK_UNAVAILABLE = "unavailable"
BLOCK_SEASON_NOT_FOUND = "season_not_found"

PassSource = Literal["subscription", "season_pass"]
QueueState = Literal["idle", "waiting", "matched"]


class _BlockUnavailable(Exception):
    """Falha esperada de um bloco, com código estável para o cliente."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class _UnusedCepResolver:
    """Resolver de CEP que o bootstrap não usa (a leitura do perfil não resolve CEP)."""

    def resolve(self, cep: str) -> CepLocation:
        raise AssertionError("bootstrap não resolve CEP")


_UNUSED_CEP = _UnusedCepResolver()


# -- Blocos: cada um aceita ``available``/``error`` e um ``data`` opcional. ----


class ProfileBlock(BaseModel):
    available: bool
    error: str | None = None
    data: ProfileResponse | None = None


class WalletSummary(BaseModel):
    """Resumo exibido na home; extrato e lotes completos continuam em /me/tickets."""

    balance: int
    source: Literal["ledger"] = "ledger"
    active_lots: int
    next_expiry_at: datetime | None


class WalletBlock(BaseModel):
    available: bool
    error: str | None = None
    data: WalletSummary | None = None


class EquippedBadgeView(BaseModel):
    badge_id: UUID
    code: str
    name: str
    kind: str
    slot: int


class ProgressSummary(BaseModel):
    """Campos de ``ProgressView`` + insígnias equipadas do próprio jogador."""

    season: SeasonView
    xp_total: int
    level: int
    tier: str
    next_level_xp: int | None
    streak: StreakView
    equipped_badges: list[EquippedBadgeView]


class ProgressBlock(BaseModel):
    available: bool
    error: str | None = None
    data: ProgressSummary | None = None


class LobbyKeySummary(BaseModel):
    balance: int


class LobbyKeyBlock(BaseModel):
    available: bool
    error: str | None = None
    data: LobbyKeySummary | None = None


class SeasonPassSummary(BaseModel):
    active: bool
    source: PassSource | None
    status: str
    expires_at: datetime | None
    season_pass_id: UUID | None
    purchase_available: bool


class SeasonPassBlock(BaseModel):
    available: bool
    error: str | None = None
    data: SeasonPassSummary | None = None


class QueueSummary(BaseModel):
    state: QueueState
    waiting_count: int
    matched_count: int
    current_match: QueueEntryResponse | None


class QueueBlock(BaseModel):
    available: bool
    error: str | None = None
    data: QueueSummary | None = None


class NotificationSummary(BaseModel):
    unread_count: int


class NotificationBlock(BaseModel):
    available: bool
    error: str | None = None
    data: NotificationSummary | None = None


class PrivacySummary(BaseModel):
    # O app usa este flag para esconder a tela de apagar dados de conta restrita.
    can_delete_account: bool


class PrivacyBlock(BaseModel):
    available: bool
    error: str | None = None
    data: PrivacySummary | None = None
    # Atalho aditivo para o app: ``privacy.can_delete_account`` além de
    # ``privacy.data.can_delete_account`` (o bloco segue o formato dos demais).
    can_delete_account: bool | None = None


class BootstrapView(BaseModel):
    """Contrato versionado da home. ``partial`` indica algum bloco indisponível."""

    schema_version: Literal[1] = 1
    generated_at: datetime
    partial: bool
    profile: ProfileBlock
    wallet: WalletBlock
    lobby_keys: LobbyKeyBlock
    progress: ProgressBlock
    season_pass: SeasonPassBlock
    queue: QueueBlock
    notifications: NotificationBlock
    privacy: PrivacyBlock


# -- Leitura de cada bloco (sempre com as funções de domínio existentes). -----


def _profile_data(session: Session, user_id: UUID) -> ProfileResponse:
    service = ProfileService(session, _UNUSED_CEP)
    return profile_response(session, service.get_profile(user_id))


def _wallet_data(session: Session, user_id: UUID, now: datetime) -> WalletSummary:
    lots = list_lots(session, user_id)
    balance = get_balance(session, user_id, now=now)
    expiries = [ensure_utc(lot.expires_at) for lot in lots if lot.expires_at is not None]
    return WalletSummary(
        balance=balance,
        active_lots=len(lots),
        next_expiry_at=min(expiries) if expiries else None,
    )


def _lobby_keys_data(session: Session, user_id: UUID, now: datetime) -> LobbyKeySummary:
    return LobbyKeySummary(balance=lobby_key_balance(session, user_id, now=now))


def _progress_data(
    session: Session,
    user_id: UUID,
    now: datetime,
) -> ProgressSummary:
    view: ProgressView | None = build_progress(session, user_id, now)
    if view is None:
        raise _BlockUnavailable(BLOCK_SEASON_NOT_FOUND)
    equipped = [
        EquippedBadgeView(
            badge_id=badge.id,
            code=badge.code,
            name=badge.name,
            kind=badge.kind,
            slot=record.equipped_slot,
        )
        for record, badge in list_badges(session, user_id)
        if record.equipped_slot is not None
    ]
    equipped.sort(key=lambda item: item.slot)
    return ProgressSummary(
        season=view.season,
        xp_total=view.xp_total,
        level=view.level,
        tier=view.tier,
        next_level_xp=view.next_level_xp,
        streak=view.streak,
        equipped_badges=equipped,
    )


def _season_pass_data(
    session: Session,
    user_id: UUID,
    settings: Settings,
) -> SeasonPassSummary:
    view: SeasonPassStateView = season_pass_view(session, user_id, settings)
    return SeasonPassSummary(
        active=view.active,
        source=view.source,
        status=view.status,
        expires_at=view.expires_at,
        season_pass_id=view.season_pass_id,
        purchase_available=view.purchase_available,
    )


def _queue_data(session: Session, user_id: UUID, settings: Settings) -> QueueSummary:
    service = build_matchmaking_service(session, settings)
    view = queue_state_view(session, service, user_id)
    if view.matched:
        state: QueueState = "matched"
    elif view.entries:
        state = "waiting"
    else:
        state = "idle"
    return QueueSummary(
        state=state,
        waiting_count=len(view.entries),
        matched_count=len(view.matched),
        current_match=view.matched[0] if view.matched else None,
    )


def _notifications_data(session: Session, user_id: UUID) -> NotificationSummary:
    return NotificationSummary(unread_count=NotificationService(session).unread_count(user_id))


def _privacy_data(
    session: Session,
    user_id: UUID,
    settings: Settings,
) -> PrivacySummary:
    service = PrivacyService(
        session,
        secret=settings.phone_hash_secret.get_secret_value(),
    )
    return PrivacySummary(can_delete_account=service.can_delete_account(user_id))


# -- Execução tolerante e (quando possível) paralela. ------------------------

BlockBuilder = Callable[[Session], object]
_Job = tuple[str, BlockBuilder]


def _execute(
    build: BlockBuilder,
    session: Session,
    bind: Engine | None,
) -> object:
    """Roda o bloco na sessão da requisição ou em uma sessão própria.

    Nenhum bloco confirma transação: a leitura pode aplicar a expiração
    preguiçosa de chaves, mas o efeito não é persistido por um GET.
    """

    if bind is None:
        try:
            return build(session)
        except Exception:
            session.rollback()
            raise

    with Session(bind=bind, expire_on_commit=False) as own:
        try:
            return build(own)
        except Exception:
            own.rollback()
            raise


def _run_block(
    name: str,
    build: BlockBuilder,
    session: Session,
    bind: Engine | None,
) -> tuple[object | None, str | None]:
    """Nunca propaga erro: o bloco vira (None, código) e os demais continuam."""

    try:
        return _execute(build, session, bind), None
    except _BlockUnavailable as exc:
        logger.warning("bootstrap_block_unavailable block=%s code=%s", name, exc.code)
        return None, exc.code
    except Exception as exc:  # noqa: BLE001 - tolerância deliberada por bloco
        logger.warning(
            "bootstrap_block_unavailable block=%s error_type=%s",
            name,
            type(exc).__name__,
        )
        return None, BLOCK_UNAVAILABLE


def _parallel_bind(session: Session) -> Engine | None:
    """Engine com conexões independentes; ``None`` em SQLite de teste."""

    bind = session.get_bind()
    if isinstance(bind, Engine) and bind.dialect.name != "sqlite":
        return bind
    return None


def _collect(
    session: Session,
    bind: Engine | None,
    jobs: list[_Job],
) -> dict[str, tuple[object | None, str | None]]:
    if bind is None:
        return {name: _run_block(name, build, session, None) for name, build in jobs}

    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futures = [pool.submit(_run_block, name, build, session, bind) for name, build in jobs]
        return {name: future.result() for (name, _build), future in zip(jobs, futures, strict=True)}


@router.get("/bootstrap", response_model=BootstrapView)
def read_bootstrap(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> BootstrapView:
    """Estado da home do próprio jogador em uma única chamada.

    Sem token: 401. Não aceita id de usuário. Cada bloco pode vir com
    ``available=false`` sem derrubar os demais; ``partial`` resume isso.
    """

    user_id = current.user_id
    now = utcnow()
    jobs: list[_Job] = [
        ("profile", lambda s: _profile_data(s, user_id)),
        ("wallet", lambda s: _wallet_data(s, user_id, now)),
        ("lobby_keys", lambda s: _lobby_keys_data(s, user_id, now)),
        ("progress", lambda s: _progress_data(s, user_id, now)),
        ("season_pass", lambda s: _season_pass_data(s, user_id, settings)),
        ("queue", lambda s: _queue_data(s, user_id, settings)),
        ("notifications", lambda s: _notifications_data(s, user_id)),
        ("privacy", lambda s: _privacy_data(s, user_id, settings)),
    ]
    outcomes = _collect(session, _parallel_bind(session), jobs)

    profile_value, profile_error = outcomes["profile"]
    wallet_value, wallet_error = outcomes["wallet"]
    keys_value, keys_error = outcomes["lobby_keys"]
    progress_value, progress_error = outcomes["progress"]
    pass_value, pass_error = outcomes["season_pass"]
    queue_value, queue_error = outcomes["queue"]
    notifications_value, notifications_error = outcomes["notifications"]
    privacy_value, privacy_error = outcomes["privacy"]

    profile = (
        ProfileBlock(available=True, data=ProfileResponse.model_validate(profile_value))
        if profile_value is not None
        else ProfileBlock(available=False, error=profile_error or BLOCK_UNAVAILABLE)
    )
    wallet = (
        WalletBlock(available=True, data=WalletSummary.model_validate(wallet_value))
        if wallet_value is not None
        else WalletBlock(available=False, error=wallet_error or BLOCK_UNAVAILABLE)
    )
    lobby_keys = (
        LobbyKeyBlock(available=True, data=LobbyKeySummary.model_validate(keys_value))
        if keys_value is not None
        else LobbyKeyBlock(available=False, error=keys_error or BLOCK_UNAVAILABLE)
    )
    progress = (
        ProgressBlock(available=True, data=ProgressSummary.model_validate(progress_value))
        if progress_value is not None
        else ProgressBlock(available=False, error=progress_error or BLOCK_UNAVAILABLE)
    )
    season_pass = (
        SeasonPassBlock(available=True, data=SeasonPassSummary.model_validate(pass_value))
        if pass_value is not None
        else SeasonPassBlock(available=False, error=pass_error or BLOCK_UNAVAILABLE)
    )
    queue = (
        QueueBlock(available=True, data=QueueSummary.model_validate(queue_value))
        if queue_value is not None
        else QueueBlock(available=False, error=queue_error or BLOCK_UNAVAILABLE)
    )
    notifications = (
        NotificationBlock(
            available=True,
            data=NotificationSummary.model_validate(notifications_value),
        )
        if notifications_value is not None
        else NotificationBlock(available=False, error=notifications_error or BLOCK_UNAVAILABLE)
    )
    privacy_summary = (
        PrivacySummary.model_validate(privacy_value) if privacy_value is not None else None
    )
    privacy = (
        PrivacyBlock(
            available=True,
            data=privacy_summary,
            can_delete_account=privacy_summary.can_delete_account,
        )
        if privacy_summary is not None
        else PrivacyBlock(available=False, error=privacy_error or BLOCK_UNAVAILABLE)
    )

    blocks = (
        profile,
        wallet,
        lobby_keys,
        progress,
        season_pass,
        queue,
        notifications,
        privacy,
    )
    return BootstrapView(
        generated_at=now,
        partial=any(not block.available for block in blocks),
        profile=profile,
        wallet=wallet,
        lobby_keys=lobby_keys,
        progress=progress,
        season_pass=season_pass,
        queue=queue,
        notifications=notifications,
        privacy=privacy,
    )


__all__ = ["router"]
