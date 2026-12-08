"""Regras de indicação por código.

Ciclo: cadastro cria convite ``PENDING``; a primeira partida ``FINALIZED``
com presença do convidado qualifica o convite e credita +1 Chave de Lobby para
cada lado elegível, na mesma transação do fato. Replays são no-op.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.modules.analytics.events import AnalyticsRecorder
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import User
from app.modules.lobby_keys.models import LobbyKey
from app.modules.lobby_keys.service import grant as grant_lobby_key
from app.modules.matches.models import Match, MatchParticipant
from app.modules.referrals.models import (
    REFERRAL_INVITE_STATUSES,
    ReferralCode,
    ReferralInvite,
)
from app.modules.season.models import Season
from app.modules.season.service import SeasonNotFound, active_season

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8
CODE_PATTERN_LENGTH = CODE_LENGTH
DEFAULT_CODE_TTL_DAYS = 30
DEFAULT_INVITE_TTL_DAYS = 90
DEFAULT_MONTHLY_LIMIT = 3
DEFAULT_SEASON_LIMIT = 9


class ReferralError(Exception):
    """Erro de domínio da indicação."""


class InvalidReferralCode(ReferralError):
    """Formato inválido, código desconhecido, revogado ou de conta removida."""


class ReferralExpired(ReferralError):
    """Código fora dos 30 dias de validade."""


class ReferralAlreadyUsed(ReferralError):
    """O convidado já tem convite registrado, em qualquer estado."""


@dataclass(frozen=True)
class ReferralCounts:
    pending: int
    qualified: int
    rejected: int
    expired: int


@dataclass(frozen=True)
class ReferralOverview:
    code: str
    expires_at: datetime
    invitees: ReferralCounts
    keys_credited: int
    month_used: int
    season_used: int
    month_limit: int
    season_limit: int
    rotated: bool = False


def normalize_code(raw: str) -> str:
    """Normaliza para o formato canônico sem separador."""

    if not isinstance(raw, str):
        raise InvalidReferralCode("código inválido")
    cleaned = raw.replace("-", "").replace(" ", "").strip().upper()
    if len(cleaned) != CODE_LENGTH:
        raise InvalidReferralCode("código inválido")
    if any(char not in CODE_ALPHABET for char in cleaned):
        raise InvalidReferralCode("código inválido")
    return cleaned


def generate_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def hash_installation(installation_id: str, secret: str) -> str:
    """HMAC do install id aleatório; o valor em claro nunca é persistido."""

    message = f"installation:{installation_id.strip()}".encode()
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def _settings_ttls() -> tuple[int, int, int, int]:
    settings = get_settings()
    return (
        settings.referral_code_ttl_days,
        settings.referral_invite_ttl_days,
        settings.referral_monthly_limit,
        settings.referral_season_limit,
    )


def _emit(
    session: Session,
    *,
    event_name: str,
    event_id: str,
    occurred_at: datetime,
    properties: dict[str, object],
    user_id: uuid.UUID | None = None,
) -> None:
    AnalyticsRecorder(session).record(
        event_name=event_name,
        event_id=event_id,
        occurred_at=occurred_at,
        properties=properties,
        user_id=user_id,
    )


def _active_code_row(session: Session, user_id: uuid.UUID) -> ReferralCode | None:
    return session.scalar(
        select(ReferralCode)
        .where(
            ReferralCode.user_id == user_id,
            ReferralCode.revoked_at.is_(None),
        )
        .with_for_update()
    )


def ensure_code(
    session: Session,
    user_id: uuid.UUID,
    *,
    installation_hash: str | None = None,
    now: datetime | None = None,
) -> tuple[ReferralCode, bool]:
    """Devolve o código ativo, rotacionando preguiçosamente o vencido.

    Retorna ``(código, rotacionado)``. A linha do usuário é travada para
    serializar duas leituras concorrentes da mesma conta.
    """

    moment = ensure_utc(now or utcnow())
    code_ttl_days, _, _, _ = _settings_ttls()

    session.get(User, user_id, with_for_update=True)
    row = _active_code_row(session, user_id)
    rotated = False
    if row is not None and ensure_utc(row.expires_at) <= moment:
        row.revoked_at = moment
        row = None
        rotated = True

    if row is None:
        row = _create_code(session, user_id, moment, code_ttl_days)
        if rotated:
            _emit(
                session,
                event_name="referral_code_rotated",
                event_id=f"referral_code_rotated:{row.id}",
                occurred_at=moment,
                properties={"user_id": str(user_id), "reason": "expired"},
                user_id=user_id,
            )

    if installation_hash is not None:
        row.owner_installation_hash = installation_hash
        session.flush()

    return row, rotated


def _create_code(
    session: Session,
    user_id: uuid.UUID,
    moment: datetime,
    ttl_days: int,
) -> ReferralCode:
    for _ in range(8):
        candidate = generate_code()
        exists = session.scalar(select(ReferralCode.id).where(ReferralCode.code == candidate))
        if exists is not None:
            continue
        row = ReferralCode(
            user_id=user_id,
            code=candidate,
            created_at=moment,
            expires_at=moment + timedelta(days=ttl_days),
        )
        try:
            with session.begin_nested():
                session.add(row)
                session.flush()
        except IntegrityError:
            continue
        return row
    raise ReferralError("não foi possível gerar um código único")


def resolve_code(session: Session, raw_code: str, *, now: datetime | None = None) -> ReferralCode:
    """Resolve o código digitável ou levanta o erro do contrato."""

    moment = ensure_utc(now or utcnow())
    normalized = normalize_code(raw_code)
    row = session.scalar(select(ReferralCode).where(ReferralCode.code == normalized))
    if row is None or row.revoked_at is not None:
        raise InvalidReferralCode("código inválido")
    owner = session.get(User, row.user_id)
    if owner is None or owner.status == "deleted":
        raise InvalidReferralCode("código inválido")
    if ensure_utc(row.expires_at) <= moment:
        raise ReferralExpired("código expirado")
    return row


def invite_for(session: Session, *, invitee_user_id: uuid.UUID) -> ReferralInvite | None:
    return session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitee_user_id)
    )


def create_invite(
    session: Session,
    *,
    invitee_user_id: uuid.UUID,
    raw_code: str,
    invitee_installation_hash: str | None = None,
    now: datetime | None = None,
) -> ReferralInvite:
    """Cria o convite do cadastro; não credita nenhuma chave."""

    moment = ensure_utc(now or utcnow())
    _, invite_ttl_days, _, _ = _settings_ttls()
    code = resolve_code(session, raw_code, now=moment)
    if code.user_id == invitee_user_id:
        raise InvalidReferralCode("código inválido")
    if invite_for(session, invitee_user_id=invitee_user_id) is not None:
        raise ReferralAlreadyUsed("convite já registrado")

    status = "PENDING"
    reason: str | None = None
    if (
        invitee_installation_hash is not None
        and code.owner_installation_hash is not None
        and hmac.compare_digest(invitee_installation_hash, code.owner_installation_hash)
    ):
        status = "REJECTED"
        reason = "referral_self"

    invite = ReferralInvite(
        code_id=code.id,
        referrer_user_id=code.user_id,
        invitee_user_id=invitee_user_id,
        invitee_installation_hash=invitee_installation_hash,
        status=status,
        reason_code=reason,
        created_at=moment,
        expires_at=moment + timedelta(days=invite_ttl_days),
    )
    session.add(invite)
    session.flush()
    _emit(
        session,
        event_name="referral_redeemed",
        event_id=f"referral_redeemed:{invite.id}",
        occurred_at=moment,
        properties={
            "invite_id": str(invite.id),
            "referrer_user_id": str(code.user_id),
            "invitee_user_id": str(invitee_user_id),
            "status": status.lower(),
        },
        user_id=invitee_user_id,
    )
    return invite


def _month_bounds(moment: datetime) -> tuple[datetime, datetime]:
    start = datetime(moment.year, moment.month, 1, tzinfo=UTC)
    if moment.month == 12:
        end = datetime(moment.year + 1, 1, 1, tzinfo=UTC)
    else:
        end = datetime(moment.year, moment.month + 1, 1, tzinfo=UTC)
    return start, end


def _qualified_count(
    session: Session,
    *,
    referrer_user_id: uuid.UUID,
    start: datetime,
    end: datetime | None = None,
    season_id: uuid.UUID | None = None,
) -> int:
    statement = select(func.count(ReferralInvite.id)).where(
        ReferralInvite.referrer_user_id == referrer_user_id,
        ReferralInvite.status == "QUALIFIED",
    )
    if end is not None:
        statement = statement.where(
            ReferralInvite.qualified_at >= start,
            ReferralInvite.qualified_at < end,
        )
    if season_id is not None:
        statement = statement.where(ReferralInvite.season_id == season_id)
    return int(session.scalar(statement) or 0)


def _installation_count(
    session: Session,
    *,
    installation_hash: str,
    start: datetime,
    end: datetime | None = None,
    season_id: uuid.UUID | None = None,
) -> int:
    statement = select(func.count(ReferralInvite.id)).where(
        ReferralInvite.invitee_installation_hash == installation_hash,
        ReferralInvite.status == "QUALIFIED",
    )
    if end is not None:
        statement = statement.where(
            ReferralInvite.qualified_at >= start,
            ReferralInvite.qualified_at < end,
        )
    if season_id is not None:
        statement = statement.where(ReferralInvite.season_id == season_id)
    return int(session.scalar(statement) or 0)


def _lock_installation(session: Session, installation_hash: str | None) -> None:
    """Serializa a contagem por instalação quando dois convidantes concorrem."""

    if installation_hash is None or session.get_bind().dialect.name != "postgresql":
        return
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": installation_hash},
    )


def _over_limit(
    session: Session,
    *,
    invite: ReferralInvite,
    moment: datetime,
    season: Season | None,
) -> bool:
    _, _, monthly_limit, season_limit = _settings_ttls()
    month_start, month_end = _month_bounds(moment)

    if (
        _qualified_count(
            session,
            referrer_user_id=invite.referrer_user_id,
            start=month_start,
            end=month_end,
        )
        >= monthly_limit
    ):
        return True
    if (
        season is not None
        and _qualified_count(
            session,
            referrer_user_id=invite.referrer_user_id,
            start=ensure_utc(season.starts_at),
            season_id=season.id,
        )
        >= season_limit
    ):
        return True

    if invite.invitee_installation_hash is not None:
        if (
            _installation_count(
                session,
                installation_hash=invite.invitee_installation_hash,
                start=month_start,
                end=month_end,
            )
            >= monthly_limit
        ):
            return True
        if (
            season is not None
            and _installation_count(
                session,
                installation_hash=invite.invitee_installation_hash,
                start=ensure_utc(season.starts_at),
                season_id=season.id,
            )
            >= season_limit
        ):
            return True
    return False


def _lock_invite(session: Session, invite_id: uuid.UUID) -> ReferralInvite | None:
    """Trava a linha do convite e devolve o estado já commitado.

    ``populate_existing`` é obrigatório: sem ele a sessão poderia reutilizar a
    instância em memória (``PENDING``) mesmo depois de outra transação ter
    qualificado/creditado o mesmo convite.
    """

    return session.scalar(
        select(ReferralInvite)
        .where(ReferralInvite.id == invite_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _grant_side(
    session: Session,
    *,
    invite: ReferralInvite,
    side: str,
    user_id: uuid.UUID,
    season: Season,
    moment: datetime,
) -> LobbyKey | None:
    source_ref = f"referral:{invite.id}:{side}"
    existing = session.scalar(
        select(LobbyKey.id).where(
            LobbyKey.source == "referral",
            LobbyKey.source_ref == source_ref,
        )
    )
    if existing is not None:
        return None
    try:
        with session.begin_nested():
            key = grant_lobby_key(
                session,
                user_id=user_id,
                source="referral",
                season_id=season.id,
                source_ref=source_ref,
                expires_at=ensure_utc(season.ends_at),
                now=moment,
            )
    except IntegrityError:
        # Corrida entre dois créditos do mesmo convite/lado: o índice único
        # parcial de ``lobby_keys(source_ref)`` decidiu. Só engole se a chave
        # realmente existe; qualquer outra violação sobe.
        existing = session.scalar(
            select(LobbyKey.id).where(
                LobbyKey.source == "referral",
                LobbyKey.source_ref == source_ref,
            )
        )
        if existing is not None:
            return None
        raise
    _emit(
        session,
        event_name="referral_credit_granted",
        event_id=f"referral_credit_granted:{invite.id}:{side}",
        occurred_at=moment,
        properties={
            "invite_id": str(invite.id),
            "side": side,
            "key_id": str(key.id),
        },
        user_id=user_id,
    )
    return key


def _qualify_one(
    session: Session,
    invite: ReferralInvite,
    match: Match,
    *,
    moment: datetime,
) -> bool:
    """Qualifica um convite sob lock; retorna ``True`` só na transição real."""

    locked = _lock_invite(session, invite.id)
    if locked is None or locked.status != "PENDING":
        return False
    if match.state != "FINALIZED" or match.finalized_at is None:
        return False
    participant = session.scalar(
        select(MatchParticipant).where(
            MatchParticipant.match_id == match.id,
            MatchParticipant.user_id == locked.invitee_user_id,
            MatchParticipant.status == "checked_in",
        )
    )
    if participant is None:
        return False

    finalized_at = ensure_utc(match.finalized_at)
    if finalized_at > ensure_utc(locked.expires_at):
        locked.status = "EXPIRED"
        session.flush()
        _emit_invite_expired(session, locked, moment)
        return False

    invitee = session.get(User, locked.invitee_user_id)
    if invitee is None or invitee.status != "active":
        # Suspenso/banido no crédito: reavalia enquanto a janela estiver aberta.
        return False

    # A linha do convidante serializa contagem e crédito, inclusive quando o
    # código dele já foi rotacionado entre dois convites.
    referrer = session.get(
        User,
        locked.referrer_user_id,
        with_for_update=True,
        populate_existing=True,
    )
    _lock_installation(session, locked.invitee_installation_hash)
    try:
        season = active_season(session, finalized_at)
    except SeasonNotFound:
        season = None

    if _over_limit(session, invite=locked, moment=finalized_at, season=season):
        locked.status = "REJECTED"
        locked.reason_code = "referral_limit"
        session.flush()
        return False

    locked.status = "QUALIFIED"
    locked.qualified_at = finalized_at
    locked.qualified_match_id = match.id
    locked.season_id = season.id if season is not None else None
    session.flush()
    _emit(
        session,
        event_name="referral_qualified",
        event_id=f"referral_qualified:{locked.id}",
        occurred_at=finalized_at,
        properties={
            "invite_id": str(locked.id),
            "referrer_user_id": str(locked.referrer_user_id),
            "match_id": str(match.id),
        },
        user_id=locked.invitee_user_id,
    )

    if season is None:
        return True
    _grant_side(
        session,
        invite=locked,
        side="invitee",
        user_id=locked.invitee_user_id,
        season=season,
        moment=finalized_at,
    )
    if referrer is not None and referrer.status == "active":
        _grant_side(
            session,
            invite=locked,
            side="referrer",
            user_id=locked.referrer_user_id,
            season=season,
            moment=finalized_at,
        )
    return True


def _emit_invite_expired(
    session: Session,
    invite: ReferralInvite,
    moment: datetime,
) -> None:
    _emit(
        session,
        event_name="referral_invite_expired",
        event_id=f"referral_invite_expired:{invite.id}",
        occurred_at=moment,
        properties={"invite_id": str(invite.id)},
        user_id=invite.invitee_user_id,
    )


def qualify_for_finalized_match(
    session: Session,
    match: Match,
    *,
    now: datetime | None = None,
) -> int:
    """Qualifica convites ``PENDING`` dos presentes na partida finalizada."""

    if match.state != "FINALIZED" or match.finalized_at is None:
        return 0
    moment = ensure_utc(now or match.finalized_at)
    present = session.scalars(
        select(MatchParticipant.user_id).where(
            MatchParticipant.match_id == match.id,
            MatchParticipant.status == "checked_in",
        )
    ).all()
    if not present:
        return 0
    invites = session.scalars(
        select(ReferralInvite).where(
            ReferralInvite.invitee_user_id.in_(present),
            ReferralInvite.status == "PENDING",
        )
    ).all()
    qualified = 0
    for invite in invites:
        if _qualify_one(session, invite, match, moment=moment):
            qualified += 1
    return qualified


def _finalized_match_for_invite(session: Session, invite: ReferralInvite) -> Match | None:
    return session.scalar(
        select(Match)
        .join(MatchParticipant, MatchParticipant.match_id == Match.id)
        .where(
            MatchParticipant.user_id == invite.invitee_user_id,
            MatchParticipant.status == "checked_in",
            Match.state == "FINALIZED",
            Match.finalized_at.is_not(None),
            Match.finalized_at <= invite.expires_at,
        )
        .order_by(Match.finalized_at.asc(), Match.id.asc())
        .limit(1)
    )


def expire_pending(session: Session, *, now: datetime | None = None) -> int:
    """Expira convites vencidos sem crédito, qualificando os elegíveis antes."""

    moment = ensure_utc(now or utcnow())
    pending = session.scalars(
        select(ReferralInvite)
        .where(
            ReferralInvite.status == "PENDING",
            ReferralInvite.expires_at <= moment,
        )
        .with_for_update()
    ).all()
    expired = 0
    for invite in pending:
        match = _finalized_match_for_invite(session, invite)
        if match is not None:
            _qualify_one(session, invite, match, moment=moment)
            if invite.status != "PENDING":
                continue
        # Sem partida dentro da janela (ou convidado ainda suspenso quando a
        # janela fechou): vence sem crédito.
        invite.status = "EXPIRED"
        session.flush()
        _emit_invite_expired(session, invite, moment)
        expired += 1
    return expired


def grant_qualified_without_keys(session: Session, *, now: datetime | None = None) -> int:
    """Concede chaves de convites já ``QUALIFIED`` quando a temporada abriu."""

    moment = ensure_utc(now or utcnow())
    try:
        season = active_season(session, moment)
    except SeasonNotFound:
        return 0
    invites = session.scalars(
        select(ReferralInvite)
        .where(
            ReferralInvite.status == "QUALIFIED",
            ReferralInvite.season_id.is_(None),
        )
        .order_by(ReferralInvite.qualified_at.asc(), ReferralInvite.id.asc())
    ).all()
    granted = 0
    for invite in invites:
        locked = _lock_invite(session, invite.id)
        if locked is None or locked.status != "QUALIFIED" or locked.season_id is not None:
            continue
        invitee = session.get(User, locked.invitee_user_id)
        if invitee is None or invitee.status != "active":
            # Sem temporada + convidado suspenso: mantém pendente de crédito
            # para a próxima reconciliação, em vez de gravar season_id sem chave.
            continue
        locked.season_id = season.id
        session.flush()
        if (
            _grant_side(
                session,
                invite=locked,
                side="invitee",
                user_id=locked.invitee_user_id,
                season=season,
                moment=moment,
            )
            is not None
        ):
            granted += 1
        referrer = session.get(User, locked.referrer_user_id)
        if referrer is not None and referrer.status == "active":
            if (
                _grant_side(
                    session,
                    invite=locked,
                    side="referrer",
                    user_id=locked.referrer_user_id,
                    season=season,
                    moment=moment,
                )
                is not None
            ):
                granted += 1
    return granted


def overview(
    session: Session,
    user_id: uuid.UUID,
    *,
    installation_hash: str | None = None,
    now: datetime | None = None,
) -> ReferralOverview:
    moment = ensure_utc(now or utcnow())
    code, rotated = ensure_code(
        session,
        user_id,
        installation_hash=installation_hash,
        now=moment,
    )

    counts = {status: 0 for status in REFERRAL_INVITE_STATUSES}
    rows = session.execute(
        select(ReferralInvite.status, func.count(ReferralInvite.id))
        .where(ReferralInvite.referrer_user_id == user_id)
        .group_by(ReferralInvite.status)
    ).all()
    for status, count in rows:
        counts[str(status)] = int(count)

    keys_credited = int(
        session.scalar(
            select(func.count(LobbyKey.id)).where(
                LobbyKey.user_id == user_id,
                LobbyKey.source == "referral",
            )
        )
        or 0
    )

    month_start, month_end = _month_bounds(moment)
    month_used = _qualified_count(
        session,
        referrer_user_id=user_id,
        start=month_start,
        end=month_end,
    )
    try:
        season = active_season(session, moment)
    except SeasonNotFound:
        season = None
    season_used = 0
    if season is not None:
        season_used = _qualified_count(
            session,
            referrer_user_id=user_id,
            start=ensure_utc(season.starts_at),
            season_id=season.id,
        )

    _, _, monthly_limit, season_limit = _settings_ttls()
    return ReferralOverview(
        code=code.code,
        expires_at=ensure_utc(code.expires_at),
        invitees=ReferralCounts(
            pending=counts["PENDING"],
            qualified=counts["QUALIFIED"],
            rejected=counts["REJECTED"],
            expired=counts["EXPIRED"],
        ),
        keys_credited=keys_credited,
        month_used=month_used,
        season_used=season_used,
        month_limit=monthly_limit,
        season_limit=season_limit,
        rotated=rotated,
    )
