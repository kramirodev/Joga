"""Banimento anti-fuga: sinais hasheados, alvos de restrição e auditoria.

A política aprovada está na ADR 0091. Nenhum sinal é persistido em claro e
nenhum hash é devolvido pela API. Banir suspende a conta, revoga as sessões e
cria alvos para e-mail(s), telefone e instalações conhecidas. Desbanir reativa
a conta e revoga os alvos ativos. Contas que compartilham um sinal não são
suspensas automaticamente; o admin decide.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.modules.email.addresses import hash_email
from app.modules.email.models import UserEmail
from app.modules.identity.audit import record_audit
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import User, UserPhone
from app.modules.identity.sessions import SessionService
from app.modules.privacy.models import UserInstallationSignal, UserRestrictionTarget


class PrivacyError(Exception):
    """Erro base de privacidade/restrição."""


class AccountRestricted(PrivacyError):
    """Conta suspensa ou sinal ativo impede a operação solicitada."""


class PrivacyUserNotFound(PrivacyError):
    """Usuário inexistente."""


class InvalidBanExpiry(PrivacyError):
    """Data de expiração do banimento inválida."""


class InvalidBanState(PrivacyError):
    """Estado da conta não permite a operação (ex.: conta apagada)."""


@dataclass(frozen=True)
class BanResult:
    user_id: uuid.UUID
    status: str
    suspended_until: datetime | None
    restrictions_created: int
    active_restrictions: int
    sessions_revoked: int


@dataclass(frozen=True)
class UnbanResult:
    user_id: uuid.UUID
    status: str
    suspended_until: datetime | None
    restrictions_revoked: int


class PrivacyService:
    """Leitura/escrita das restrições e dos sinais de instalação."""

    def __init__(self, session: Session, *, secret: str) -> None:
        if not secret:
            raise ValueError("segredo de privacidade não pode ser vazio")
        self._session = session
        self._secret = secret

    # -- sinais -------------------------------------------------------------

    def record_installation(
        self,
        user_id: uuid.UUID,
        installation_hash: str | None,
        *,
        now: datetime | None = None,
    ) -> None:
        """Mantém um único registro por conta+instalação, atualizando ``last_seen``."""

        if not installation_hash:
            return
        moment = ensure_utc(now or utcnow())
        row = self._session.scalar(
            select(UserInstallationSignal).where(
                UserInstallationSignal.user_id == user_id,
                UserInstallationSignal.installation_hash == installation_hash,
            )
        )
        if row is None:
            self._session.add(
                UserInstallationSignal(
                    user_id=user_id,
                    installation_hash=installation_hash,
                    first_seen=moment,
                    last_seen=moment,
                )
            )
        else:
            row.last_seen = moment
        self._session.flush()

    def _user_signal_hashes(
        self,
        user_id: uuid.UUID,
    ) -> tuple[list[str], list[str], list[str]]:
        email_hashes = [
            hash_email(row.email_normalized, self._secret)
            for row in self._session.scalars(
                select(UserEmail).where(
                    UserEmail.user_id == user_id,
                    UserEmail.released_at.is_(None),
                )
            )
        ]
        phone_hashes = [
            row.phone_hash
            for row in self._session.scalars(
                select(UserPhone).where(
                    UserPhone.user_id == user_id,
                    UserPhone.released_at.is_(None),
                )
            )
        ]
        installation_hashes = [
            row.installation_hash
            for row in self._session.scalars(
                select(UserInstallationSignal).where(UserInstallationSignal.user_id == user_id)
            )
        ]
        return email_hashes, phone_hashes, installation_hashes

    def is_restricted(
        self,
        *,
        email_hash: str | None = None,
        phone_hash: str | None = None,
        installation_hash: str | None = None,
    ) -> bool:
        conditions = []
        if email_hash is not None:
            conditions.append(
                (UserRestrictionTarget.signal_type == "email")
                & (UserRestrictionTarget.signal_hash == email_hash)
            )
        if phone_hash is not None:
            conditions.append(
                (UserRestrictionTarget.signal_type == "phone")
                & (UserRestrictionTarget.signal_hash == phone_hash)
            )
        if installation_hash is not None:
            conditions.append(
                (UserRestrictionTarget.signal_type == "installation")
                & (UserRestrictionTarget.signal_hash == installation_hash)
            )
        if not conditions:
            return False
        found = self._session.scalar(
            select(UserRestrictionTarget.id)
            .where(
                UserRestrictionTarget.revoked_at.is_(None),
                or_(*conditions),
            )
            .limit(1)
        )
        return found is not None

    def restricted_for_user(self, user_id: uuid.UUID) -> bool:
        emails, phones, installations = self._user_signal_hashes(user_id)
        conditions = []
        if emails:
            conditions.append(
                (UserRestrictionTarget.signal_type == "email")
                & UserRestrictionTarget.signal_hash.in_(emails)
            )
        if phones:
            conditions.append(
                (UserRestrictionTarget.signal_type == "phone")
                & UserRestrictionTarget.signal_hash.in_(phones)
            )
        if installations:
            conditions.append(
                (UserRestrictionTarget.signal_type == "installation")
                & UserRestrictionTarget.signal_hash.in_(installations)
            )
        if not conditions:
            return False
        found = self._session.scalar(
            select(UserRestrictionTarget.id)
            .where(
                UserRestrictionTarget.revoked_at.is_(None),
                or_(*conditions),
            )
            .limit(1)
        )
        return found is not None

    def can_delete_account(self, user_id: uuid.UUID) -> bool:
        user = self._session.get(User, user_id)
        if user is None or user.status != "active":
            return False
        return not self.restricted_for_user(user_id)

    # -- autorização de cadastro/login -------------------------------------

    def assert_registration_allowed(
        self,
        *,
        email_hash: str | None = None,
        phone_hash: str | None = None,
        installation_hash: str | None = None,
    ) -> None:
        if self.is_restricted(
            email_hash=email_hash,
            phone_hash=phone_hash,
            installation_hash=installation_hash,
        ):
            raise AccountRestricted("sinal de conta restrita")

    def assert_installation_not_restricted(self, installation_hash: str | None) -> None:
        if installation_hash is not None and self.is_restricted(
            installation_hash=installation_hash
        ):
            raise AccountRestricted("instalação de conta restrita")

    def assert_login_allowed(
        self,
        user: User,
        *,
        installation_hash: str | None = None,
    ) -> None:
        if user.status != "active":
            raise AccountRestricted("conta não está ativa")
        self.assert_installation_not_restricted(installation_hash)

    # -- alvos de restrição -------------------------------------------------

    def create_restriction_targets(
        self,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> int:
        moment = ensure_utc(now or utcnow())
        emails, phones, installations = self._user_signal_hashes(user_id)
        created = 0
        for signal_type, hashes in (
            ("email", emails),
            ("phone", phones),
            ("installation", installations),
        ):
            for signal_hash in hashes:
                exists = self._session.scalar(
                    select(UserRestrictionTarget.id)
                    .where(
                        UserRestrictionTarget.user_id == user_id,
                        UserRestrictionTarget.signal_type == signal_type,
                        UserRestrictionTarget.signal_hash == signal_hash,
                        UserRestrictionTarget.revoked_at.is_(None),
                    )
                    .limit(1)
                )
                if exists is not None:
                    continue
                self._session.add(
                    UserRestrictionTarget(
                        user_id=user_id,
                        signal_type=signal_type,
                        signal_hash=signal_hash,
                        created_at=moment,
                    )
                )
                created += 1
        self._session.flush()
        return created

    def revoke_restriction_targets(
        self,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> int:
        moment = ensure_utc(now or utcnow())
        rows = list(
            self._session.scalars(
                select(UserRestrictionTarget).where(
                    UserRestrictionTarget.user_id == user_id,
                    UserRestrictionTarget.revoked_at.is_(None),
                )
            )
        )
        for row in rows:
            row.revoked_at = moment
        self._session.flush()
        return len(rows)

    def list_restriction_targets(self, user_id: uuid.UUID) -> list[UserRestrictionTarget]:
        return list(
            self._session.scalars(
                select(UserRestrictionTarget)
                .where(UserRestrictionTarget.user_id == user_id)
                .order_by(UserRestrictionTarget.created_at.desc(), UserRestrictionTarget.id.desc())
            )
        )

    def active_restriction_count(self, user_id: uuid.UUID) -> int:
        return int(
            self._session.scalar(
                select(func.count())
                .select_from(UserRestrictionTarget)
                .where(
                    UserRestrictionTarget.user_id == user_id,
                    UserRestrictionTarget.revoked_at.is_(None),
                )
            )
            or 0
        )

    # -- banimento ----------------------------------------------------------

    def ban_user(
        self,
        user_id: uuid.UUID,
        *,
        reason: str,
        note: str | None,
        expires_at: datetime | None,
        sessions: SessionService,
        actor_user_id: uuid.UUID,
        now: datetime | None = None,
    ) -> BanResult:
        moment = ensure_utc(now or utcnow())
        user = self._session.get(User, user_id)
        if user is None:
            raise PrivacyUserNotFound
        if user.status == "deleted":
            raise InvalidBanState("conta apagada não pode ser banida")
        expiry = ensure_utc(expires_at) if expires_at is not None else None
        if expiry is not None and expiry <= moment:
            raise InvalidBanExpiry

        user.status = "suspended"
        user.suspended_until = expiry
        revoked_sessions = sessions.revoke_all(user_id, reason="admin_ban", now=moment)
        created = self.create_restriction_targets(user_id, now=moment)
        active = self.active_restriction_count(user_id)
        self._session.flush()
        record_audit(
            self._session,
            actor_user_id=actor_user_id,
            action="admin.user.ban",
            resource_type="user",
            resource_id=user_id,
            reason=reason,
            details={
                "note": note,
                "expires_at": expiry.isoformat() if expiry is not None else None,
                "restrictions_created": created,
                "active_restrictions": active,
                "sessions_revoked": revoked_sessions,
            },
        )
        return BanResult(
            user_id=user_id,
            status=user.status,
            suspended_until=user.suspended_until,
            restrictions_created=created,
            active_restrictions=active,
            sessions_revoked=revoked_sessions,
        )

    def unban_user(
        self,
        user_id: uuid.UUID,
        *,
        reason: str,
        actor_user_id: uuid.UUID,
        now: datetime | None = None,
    ) -> UnbanResult:
        moment = ensure_utc(now or utcnow())
        user = self._session.get(User, user_id)
        if user is None:
            raise PrivacyUserNotFound
        if user.status == "deleted":
            raise InvalidBanState("conta apagada não pode ser reativada")
        user.status = "active"
        user.suspended_until = None
        revoked = self.revoke_restriction_targets(user_id, now=moment)
        self._session.flush()
        record_audit(
            self._session,
            actor_user_id=actor_user_id,
            action="admin.user.unban",
            resource_type="user",
            resource_id=user_id,
            reason=reason,
            details={"restrictions_revoked": revoked},
        )
        return UnbanResult(
            user_id=user_id,
            status=user.status,
            suspended_until=user.suspended_until,
            restrictions_revoked=revoked,
        )


__all__ = [
    "AccountRestricted",
    "BanResult",
    "InvalidBanExpiry",
    "InvalidBanState",
    "PrivacyError",
    "PrivacyService",
    "PrivacyUserNotFound",
    "UnbanResult",
]
