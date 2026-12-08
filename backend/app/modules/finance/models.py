"""Eventos financeiros append-only (especificação de dados financeiros §3).

A tabela é o extrato analítico do produto: cada fato financeiro vira uma linha
com ``occurred_at`` e ``recorded_at``, valor em centavos e referência ao fato de
origem. Não guarda PII: apenas ``user_id`` e ``metadata`` já sanitizada.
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

# Vocabulário fechado da especificação §3, mais ``pass.refunded`` (necessário
# para o reembolso do catálogo v2). Eventos ainda sem fluxo emissor
# (chargeback/season.closed/xp.capped) entram na lista para que a primeira
# emissão não exija migração.
EVENT_TYPES = (
    "payment.created",
    "payment.approved",
    "payment.failed",
    "payment.refunded",
    "chargeback.opened",
    "chargeback.decided",
    "chargeback.won",
    "chargeback.lost",
    "ticket_lot.issued",
    "ticket.consumed",
    "pass.subscribed",
    "pass.renewed",
    "pass.canceled",
    "pass.refunded",
    "claim.granted",
    "xp.capped",
    "venue.released",
    "season.closed",
)

EVENT_SOURCES = ("api", "webhook", "worker", "admin")

_EVENT_TYPE_SQL = ", ".join(f"'{value}'" for value in EVENT_TYPES)
_SOURCE_SQL = ", ".join(f"'{value}'" for value in EVENT_SOURCES)


class FinanceEvent(Base):
    """Linha imutável do extrato financeiro analítico."""

    __tablename__ = "finance_events"
    __table_args__ = (
        CheckConstraint(
            f"event_type IN ({_EVENT_TYPE_SQL})",
            name="event_type_valid",
        ),
        CheckConstraint(
            f"source IN ({_SOURCE_SQL})",
            name="source_valid",
        ),
        CheckConstraint(
            "amount_cents IS NULL OR amount_cents >= 0",
            name="amount_non_negative",
        ),
        Index(
            "uq_finance_events_type_dedupe",
            "event_type",
            "dedupe_key",
            unique=True,
            postgresql_where=text("dedupe_key IS NOT NULL"),
            sqlite_where=text("dedupe_key IS NOT NULL"),
        ),
        Index("ix_finance_events_type_occurred", "event_type", "occurred_at"),
        Index("ix_finance_events_occurred", "occurred_at"),
        Index("ix_finance_events_user_occurred", "user_id", "occurred_at"),
        Index("ix_finance_events_ref", "ref_type", "ref_id", "occurred_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    ref_type: Mapped[str | None] = mapped_column(String(24), nullable=True)
    ref_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    amount_cents: Mapped[int | None] = mapped_column(BigInteger(), nullable=True)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="BRL", server_default=text("'BRL'")
    )
    # ``metadata`` é reservado pela Base declarativa; a coluna mantém o nome
    # exigido pela especificação.
    event_metadata: Mapped[dict[str, Any]] = mapped_column(
        "metadata",
        JsonType,
        nullable=False,
        default=dict,
        server_default=text("'{}'"),
    )
    source: Mapped[str] = mapped_column(
        String(16), nullable=False, default="api", server_default=text("'api'")
    )
    dedupe_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


__all__ = ["EVENT_SOURCES", "EVENT_TYPES", "FinanceEvent"]
