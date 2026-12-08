"""Chaves de Lobby (ADR 0082).

Uma chave é um direito pessoal, não comprável, concedido por passe ou
indicação. Ela é reservada quando o lobby aberto à fila é criado e consumida
quando a partida confirma; cancelar antes devolve a chave.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow

JsonType = JSON().with_variant(JSONB(astext_type=Text()), "postgresql")

LOBBY_KEY_SOURCES = ("pass", "referral", "admin")
LOBBY_KEY_STATUSES = ("AVAILABLE", "HELD", "CONSUMED", "EXPIRED")
LOBBY_KEY_EVENT_KINDS = ("granted", "held", "consumed", "released", "expired")


class LobbyKey(Base):
    """Direito a abrir um lobby fechado à fila casual."""

    __tablename__ = "lobby_keys"
    __table_args__ = (
        CheckConstraint(
            "source IN ('pass', 'referral', 'admin')",
            name="source_valid",
        ),
        CheckConstraint(
            "status IN ('AVAILABLE', 'HELD', 'CONSUMED', 'EXPIRED')",
            name="status_valid",
        ),
        CheckConstraint(
            "status <> 'HELD' OR held_lobby_id IS NOT NULL",
            name="held_has_lobby",
        ),
        CheckConstraint(
            "status <> 'CONSUMED' OR consumed_at IS NOT NULL",
            name="consumed_has_timestamp",
        ),
        Index("ix_lobby_keys_user_status", "user_id", "status"),
        Index("ix_lobby_keys_user_expires", "user_id", "expires_at"),
        Index("ix_lobby_keys_held_lobby", "held_lobby_id"),
        Index(
            "uq_lobby_keys_referral_source_ref",
            "source_ref",
            unique=True,
            postgresql_where=text("source = 'referral'"),
            sqlite_where=text("source = 'referral'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source: Mapped[str] = mapped_column(String(10), nullable=False)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default="AVAILABLE", server_default=text("'AVAILABLE'")
    )
    season_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("seasons.id", ondelete="SET NULL"), nullable=True
    )
    source_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    held_lobby_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="SET NULL"), nullable=True
    )
    granted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class LobbyKeyEvent(Base):
    """Extrato append-only das transições de cada chave."""

    __tablename__ = "lobby_key_events"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('granted', 'held', 'consumed', 'released', 'expired')",
            name="kind_valid",
        ),
        Index("ix_lobby_key_events_key_created", "key_id", "created_at"),
        Index("ix_lobby_key_events_lobby", "lobby_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    key_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("lobby_keys.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    lobby_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="SET NULL"), nullable=True
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # ``metadata`` é reservado pela Base declarativa; a coluna mantém o nome.
    event_metadata: Mapped[dict[str, Any]] = mapped_column(
        "metadata",
        JsonType,
        nullable=False,
        default=dict,
        server_default=text("'{}'"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
