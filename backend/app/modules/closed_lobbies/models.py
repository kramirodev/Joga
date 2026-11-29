"""Modelos do lobby fechado (ADR 0081, Fase 1).

O lobby fechado é estruturalmente separado do lobby de matchmaking
(``lobbies``): nasce da vontade do dono, nunca entra na fila e não gera
rating. A tabela própria evita que consultas de matchmaking, reserva e
resultado enxerguem um lobby fechado por engano.

Os participantes seguem o mesmo desenho de ``lobby_participants``
(``lobby_id``, ``user_id``, ``team``, ``level``) para que o chat por lobby
possa ser estendido na fase seguinte sem remodelar o domínio. Nesta fase o
chat existente continua restrito aos lobbies de matchmaking.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow

COURT_TYPES = ("PUBLIC", "PRIVATE")
PAYMENT_SPLITS = ("OWNER_100", "OWNER_50", "ALL")
CLOSED_LOBBY_STATUSES = ("OPEN", "FULL", "COURT_PENDING", "CONFIRMED", "CANCELLED")
LEVELS = ("beginner", "intermediate", "advanced")

MIN_CLOSED_LOBBY_PLAYERS = 2


class ClosedLobby(Base):
    """Lobby fechado criado e cancelado pelo dono, sem rating e sem fila."""

    __tablename__ = "closed_lobbies"
    __table_args__ = (
        CheckConstraint(
            "court_type IN ('PUBLIC', 'PRIVATE')",
            name="court_type_valid",
        ),
        CheckConstraint(
            "payment_split IN ('OWNER_100', 'OWNER_50', 'ALL')",
            name="payment_split_valid",
        ),
        CheckConstraint(
            "status IN ('OPEN', 'FULL', 'COURT_PENDING', 'CONFIRMED', 'CANCELLED')",
            name="status_valid",
        ),
        CheckConstraint(
            "level IN ('beginner', 'intermediate', 'advanced')",
            name="level_valid",
        ),
        CheckConstraint("scheduled_end_at > scheduled_start_at", name="time_order_valid"),
        CheckConstraint("duration_minutes > 0", name="duration_positive"),
        CheckConstraint("min_players >= 2", name="min_players_valid"),
        CheckConstraint("max_players >= min_players", name="max_players_valid"),
        CheckConstraint("max_players <= 40", name="max_players_ceiling"),
        CheckConstraint("max_players % 2 = 0", name="max_players_even"),
        Index("ix_closed_lobbies_status_start", "status", "scheduled_start_at"),
        Index("ix_closed_lobbies_format_status", "format_id", "status"),
        Index("ix_closed_lobbies_owner", "owner_id"),
        Index("ix_closed_lobbies_court_level", "court_type", "level"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    format_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sport_formats.id", ondelete="RESTRICT"), nullable=False
    )
    format_version: Mapped[int] = mapped_column(Integer, nullable=False)
    court_type: Mapped[str] = mapped_column(String(10), nullable=False)
    payment_split: Mapped[str] = mapped_column(String(10), nullable=False, default="OWNER_100")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="OPEN")
    level: Mapped[str] = mapped_column(String(20), nullable=False)
    scheduled_start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    scheduled_end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    min_players: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=MIN_CLOSED_LOBBY_PLAYERS
    )
    max_players: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClosedLobbyParticipant(Base):
    """Participante do lobby fechado; o dono entra automaticamente na criação."""

    __tablename__ = "closed_lobby_participants"
    __table_args__ = (
        CheckConstraint("team IN (1, 2)", name="team_valid"),
        CheckConstraint(
            "level IN ('beginner', 'intermediate', 'advanced')",
            name="level_valid",
        ),
        UniqueConstraint("lobby_id", "user_id", name="uq_closed_lobby_participants_user"),
        Index("ix_closed_lobby_participants_lobby_team", "lobby_id", "team"),
        Index("ix_closed_lobby_participants_user", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    lobby_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    team: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    level: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
