"""Tabelas do índice de confiabilidade comercial da quadra (ADR 0090).

``venue_trust_events`` é a **fonte append-only**: cada evento nasce de uma
transição de domínio no servidor, tem ``ref`` única e nunca é editado — correção
é um novo evento de reversão. ``venue_trust_accounts`` é **cache derivado** por
quadra, reconstruível a partir dos eventos; não é fonte de verdade e não pode
ser editado à mão.

Nenhuma coluna aceita nome, contato, CPF, texto de chat ou coordenada: os
detalhes carregam apenas IDs internos e códigos.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow
from app.modules.venue_trust.scoring import (
    ALGORITHM_VERSION,
    BASE_SCORE,
    EVENT_DELTAS,
    MAX_SCORE,
    MIN_QUALIFYING_EVENTS,
    MIN_SCORE,
)

EVENT_TYPES_SQL = ", ".join(f"'{name}'" for name in EVENT_DELTAS)
ACCOUNT_STATUSES = ("active", "insufficient_sample")


class VenueTrustEvent(Base):
    """Evento auditável da confiabilidade de uma quadra; append-only."""

    __tablename__ = "venue_trust_events"
    __table_args__ = (
        CheckConstraint(f"event_type IN ({EVENT_TYPES_SQL})", name="event_type_valid"),
        CheckConstraint("source IN ('system', 'support')", name="source_valid"),
        CheckConstraint("multiplier > 0", name="multiplier_positive"),
        UniqueConstraint("ref", name="uq_venue_trust_events_ref"),
        Index("ix_venue_trust_events_space_occurred", "venue_space_id", "occurred_at"),
        Index("ix_venue_trust_events_booking", "booking_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    venue_space_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("venue_spaces.id", ondelete="CASCADE"), nullable=False
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("bookings.id", ondelete="SET NULL"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    base_delta: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    multiplier: Mapped[float] = mapped_column(
        Float, nullable=False, default=1.0, server_default=text("1.0")
    )
    effective_delta: Mapped[float] = mapped_column(Float, nullable=False)
    ref: Mapped[str] = mapped_column(String(120), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reversal_of_event_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("venue_trust_events.id", ondelete="SET NULL"), nullable=True
    )
    reversal_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    decided_by_operator_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    source: Mapped[str] = mapped_column(
        String(10), nullable=False, default="system", server_default=text("'system'")
    )
    algorithm_version: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=ALGORITHM_VERSION,
        server_default=text(f"'{ALGORITHM_VERSION}'"),
    )
    details: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)


class VenueTrustAccount(Base):
    """Cache derivado do score por quadra; o recálculo sempre vence."""

    __tablename__ = "venue_trust_accounts"
    __table_args__ = (
        CheckConstraint(
            f"score BETWEEN {MIN_SCORE:.0f} AND {MAX_SCORE:.0f}", name="score_range_valid"
        ),
        CheckConstraint("status IN ('active', 'insufficient_sample')", name="status_valid"),
        CheckConstraint("qualifying_events >= 0", name="qualifying_events_non_negative"),
    )

    venue_space_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("venue_spaces.id", ondelete="CASCADE"), primary_key=True
    )
    score: Mapped[float] = mapped_column(
        Float, nullable=False, default=BASE_SCORE, server_default=text("70")
    )
    qualifying_events: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    computed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    algorithm_version: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=ALGORITHM_VERSION,
        server_default=text(f"'{ALGORITHM_VERSION}'"),
    )
    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="insufficient_sample",
        server_default=text("'insufficient_sample'"),
    )


__all__ = [
    "ACCOUNT_STATUSES",
    "MIN_QUALIFYING_EVENTS",
    "VenueTrustAccount",
    "VenueTrustEvent",
]
