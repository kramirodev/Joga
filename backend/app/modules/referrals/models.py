"""Código e convite de indicação.

O código é por conta, sem PII, e o convite nasce ``PENDING`` no cadastro.
Nenhuma chave é creditada antes da primeira partida realizada (``FINALIZED``
com presença), que é a mesma definição das estatísticas.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow

REFERRAL_INVITE_STATUSES = ("PENDING", "QUALIFIED", "REJECTED", "EXPIRED")
REFERRAL_REASON_CODES = ("referral_self", "referral_limit")


class ReferralCode(Base):
    """Código digitável de uma conta; um código ativo por conta."""

    __tablename__ = "referral_codes"
    __table_args__ = (
        CheckConstraint("expires_at > created_at", name="expiry_after_creation"),
        Index(
            "uq_referral_codes_active_user",
            "user_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
            sqlite_where=text("revoked_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    code: Mapped[str] = mapped_column(String(8), nullable=False, unique=True)
    # HMAC do último install id do dono; usado só na checagem de autoindicação.
    owner_installation_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ReferralInvite(Base):
    """Convite de indicação: um por convidado, em qualquer estado."""

    __tablename__ = "referral_invites"
    __table_args__ = (
        UniqueConstraint("invitee_user_id", name="uq_referral_invites_invitee_user_id"),
        CheckConstraint(
            "referrer_user_id <> invitee_user_id",
            name="referrer_is_not_invitee",
        ),
        CheckConstraint(
            "status IN ('PENDING', 'QUALIFIED', 'REJECTED', 'EXPIRED')",
            name="status_valid",
        ),
        CheckConstraint(
            "reason_code IS NULL OR reason_code IN ('referral_self', 'referral_limit')",
            name="reason_code_valid",
        ),
        CheckConstraint(
            "(status = 'REJECTED') = (reason_code IS NOT NULL)",
            name="rejected_has_reason",
        ),
        CheckConstraint(
            "status <> 'QUALIFIED' OR "
            "(qualified_at IS NOT NULL AND qualified_match_id IS NOT NULL)",
            name="qualified_has_evidence",
        ),
        CheckConstraint("expires_at > created_at", name="expiry_after_creation"),
        Index(
            "ix_referral_invites_referrer_status_qualified",
            "referrer_user_id",
            "status",
            "qualified_at",
        ),
        Index(
            "ix_referral_invites_installation_qualified",
            "invitee_installation_hash",
            "qualified_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    code_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("referral_codes.id", ondelete="CASCADE"), nullable=False
    )
    referrer_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    invitee_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    invitee_installation_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default="PENDING", server_default=text("'PENDING'")
    )
    reason_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    season_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("seasons.id", ondelete="SET NULL"), nullable=True
    )
    qualified_match_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("matches.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    qualified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
