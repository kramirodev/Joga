"""Modelos de OP: pontuação visível por temporada (ADR 0092).

Esta fase cria apenas o estado e o ledger. Cálculo, colocação, promoção/queda,
Lenda por vagas, reset e integração com resultados ficam para as fases
seguintes; nenhum código existente lê ou escreve estas tabelas ainda.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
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

ELOS = ("INICIADO", "COMPETIDOR", "CAMPEAO", "COROADO", "LENDA")
LENDA_ELO = "LENDA"


class PlayerSeasonOp(Base):
    """Estado visível de um jogador em uma temporada e modalidade.

    ``elo`` nulo representa o estado de colocação, em que o elo ainda não foi
    atribuído. Fora da colocação, a subdivisão é obrigatória (1 = I, 4 = IV);
    em Lenda não existe subdivisão. A tabela é uma projeção reconstruível a
    partir de ``op_events``.
    """

    __tablename__ = "player_season_op"
    __table_args__ = (
        CheckConstraint(
            "elo IS NULL OR elo IN ('INICIADO', 'COMPETIDOR', 'CAMPEAO', 'COROADO', 'LENDA')",
            name="elo_valid",
        ),
        CheckConstraint(
            "(elo IS NULL AND subdivision IS NULL) "
            "OR (elo = 'LENDA' AND subdivision IS NULL) "
            "OR (elo IN ('INICIADO', 'COMPETIDOR', 'CAMPEAO', 'COROADO') "
            "AND subdivision IS NOT NULL AND subdivision BETWEEN 1 AND 4)",
            name="subdivision_valid",
        ),
        CheckConstraint("op >= 0", name="op_non_negative"),
        Index("ix_player_season_op_format_season_op", "format_id", "season_id", "op"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    format_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sport_formats.id", ondelete="CASCADE"), primary_key=True
    )
    season_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("seasons.id", ondelete="CASCADE"), primary_key=True
    )
    # NULL enquanto o jogador está em colocação; LENDA não tem subdivisão.
    elo: Mapped[str | None] = mapped_column(String(12), nullable=True)
    # 4 = IV, 3 = III, 2 = II, 1 = I. NULL em colocação e em Lenda.
    subdivision: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    op: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # Vaga ativa na Lenda. A ordenação das 50 vagas é derivada, não persistida.
    lenda: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )


class OpEvent(Base):
    """Evento append-only do ledger de OP.

    Não sofre ``UPDATE`` nem ``DELETE``; correções são eventos compensatórios.
    ``unique(user_id, match_id)`` torna a aplicação da mesma partida idempotente.
    ``match_id`` nulo cobre eventos sem partida (reset, compensação e ajuste).
    """

    __tablename__ = "op_events"
    __table_args__ = (
        UniqueConstraint("user_id", "match_id", name="uq_op_events_user_match"),
        Index("ix_op_events_user_season_created", "user_id", "season_id", "created_at"),
        Index("ix_op_events_season_format_created", "season_id", "format_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    format_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sport_formats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    season_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("seasons.id", ondelete="CASCADE"), nullable=False, index=True
    )
    match_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("matches.id", ondelete="SET NULL"), nullable=True
    )
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    op_after: Mapped[int] = mapped_column(Integer, nullable=False)
    # Probabilidade de vitória usada no cálculo (0..1), para auditoria.
    expected: Mapped[Decimal | None] = mapped_column(Numeric(6, 4), nullable=True)
    # Cópia do MMR antes/depois para auditoria da convergência; nunca exposta.
    mmr_before: Mapped[Decimal | None] = mapped_column(Numeric(10, 4), nullable=True)
    mmr_after: Mapped[Decimal | None] = mapped_column(Numeric(10, 4), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


__all__ = ["ELOS", "LENDA_ELO", "OpEvent", "PlayerSeasonOp"]
