"""Sinais de instalação e alvos de restrição anti-fuga (LGPD/banimento).

As tabelas guardam apenas HMACs. Nunca há e-mail, telefone ou installation id
em claro; a API administrativa lista o tipo e os instantes, nunca o hash.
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

RESTRICTION_SIGNAL_TYPES = ("email", "phone", "installation")


class UserInstallationSignal(Base):
    """Instalação/dispositivo observado para uma conta, só como HMAC."""

    __tablename__ = "user_installation_signals"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "installation_hash",
            name="uq_user_installation_signals_user_hash",
        ),
        Index("ix_user_installation_signals_hash", "installation_hash"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    installation_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    first_seen: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    last_seen: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


class UserRestrictionTarget(Base):
    """Sinal ativo ou histórico que bloqueia cadastro/login de uma conta banida."""

    __tablename__ = "user_restriction_targets"
    __table_args__ = (
        CheckConstraint(
            "signal_type IN ('email', 'phone', 'installation')",
            name="signal_type_valid",
        ),
        Index(
            "uq_user_restriction_targets_active",
            "user_id",
            "signal_type",
            "signal_hash",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
            sqlite_where=text("revoked_at IS NULL"),
        ),
        Index("ix_user_restriction_targets_signal", "signal_type", "signal_hash"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    signal_type: Mapped[str] = mapped_column(String(20), nullable=False)
    signal_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


__all__ = [
    "RESTRICTION_SIGNAL_TYPES",
    "UserInstallationSignal",
    "UserRestrictionTarget",
]
