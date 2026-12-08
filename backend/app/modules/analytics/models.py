"""Modelo da Outbox de analytics (PostHog).

A tabela é append-only e a autoridade é o PostgreSQL: o evento é escrito na
mesma transação do fato de domínio e só depois drenado para o PostHog por um
worker separado. ``event_id`` é a chave de idempotência de negócio
(``<entrada|lobby>:<transição>``); ``id`` é sequencial apenas para ordenar a
drenagem (``occurred_at, id``).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow


class AnalyticsEvent(Base):
    """Evento de analytics aguardando envio ao provedor."""

    __tablename__ = "analytics_outbox"
    __table_args__ = (
        CheckConstraint("attempts >= 0", name="attempts_non_negative"),
        CheckConstraint("event_name <> ''", name="event_name_not_empty"),
        Index(
            "ix_analytics_outbox_pending",
            "processed_at",
            "next_attempt_at",
            "occurred_at",
            "id",
        ),
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    event_id: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    event_name: Mapped[str] = mapped_column(String(60), nullable=False)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    properties: Mapped[dict[str, Any]] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql"), nullable=False, default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Instante mínimo da próxima tentativa (backoff exponencial). Sem ele, um
    # erro de rede faria o worker martelar o provedor a cada ciclo.
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
