"""Modelos de OP: pontuação visível por temporada (ADR 0092).

O estado e o ledger nasceram na fase A; a fase B acrescentou a contagem de
colocação por temporada/modalidade e o tipo do evento. A fase C acrescenta o
carry de promoção/queda, as vagas de Lenda (50 por temporada/modalidade) e o
reset trimestral de MMR/OP. ``op_events`` continua append-only.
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
        CheckConstraint("placement_matches BETWEEN 0 AND 5", name="placement_matches_range"),
        CheckConstraint(
            "(elo = 'LENDA' AND lenda) "
            "OR (lenda = false AND (elo IS NULL OR elo IN "
            "('INICIADO', 'COMPETIDOR', 'CAMPEAO', 'COROADO')))",
            name="lenda_coherent",
        ),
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
    # Entrada na vaga de Lenda; NULL fora da Lenda. Apoia o desempate.
    legend_joined_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Primeira entrada no Coroado I na temporada; apoio ao desempate da Lenda.
    entered_coroado_i_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Partidas de colocação da temporada/modalidade (0..5). Fonte do OP; ao
    # completar 5, o elo/subdivisão vêm do MMR (teto Coroado III) com 0 OP.
    placement_matches: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    # Preenchido na 5ª partida de colocação; NULL enquanto está em colocação.
    placed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    ``unique(user_id, match_id, event_type)`` torna idempotente cada tipo de
    evento da mesma partida (o resultado e a entrada/saída de Lenda convivem).
    ``match_id`` nulo cobre eventos sem partida (reset, compensação e ajuste);
    o índice parcial de ``season_reset`` garante idempotência do reset por
    temporada/modalidade/jogador.
    """

    __tablename__ = "op_events"
    __table_args__ = (
        UniqueConstraint("user_id", "match_id", "event_type", name="uq_op_events_user_match_type"),
        CheckConstraint(
            "convergence IS NULL OR convergence BETWEEN -6 AND 6",
            name="convergence_range",
        ),
        Index("ix_op_events_user_season_created", "user_id", "season_id", "created_at"),
        Index("ix_op_events_season_format_created", "season_id", "format_id", "created_at"),
        Index(
            "uq_op_events_season_reset",
            "user_id",
            "season_id",
            "format_id",
            unique=True,
            postgresql_where=text("event_type = 'season_reset'"),
            sqlite_where=text("event_type = 'season_reset'"),
        ),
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
    # ``placement``, ``ranked_match``, ``no_show``, ``legend_enter``,
    # ``legend_exit`` ou ``season_reset``.
    event_type: Mapped[str] = mapped_column(
        String(24), nullable=False, default="ranked_match", server_default="ranked_match"
    )
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    op_after: Mapped[int] = mapped_column(Integer, nullable=False)
    # Antes/depois do degrau, para auditar promoção/queda com carry.
    op_before: Mapped[int | None] = mapped_column(Integer, nullable=True)
    elo_before: Mapped[str | None] = mapped_column(String(12), nullable=True)
    elo_after: Mapped[str | None] = mapped_column(String(12), nullable=True)
    subdivision_before: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    subdivision_after: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    # Ajuste de convergência efetivamente aplicado (−6..+6).
    convergence: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    # Flag de Lenda depois do evento; eventos de vaga têm delta 0.
    in_legend_after: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # Probabilidade de vitória usada no cálculo (0..1), para auditoria.
    expected: Mapped[Decimal | None] = mapped_column(Numeric(6, 4), nullable=True)
    # Cópia do MMR antes/depois para auditoria da convergência; nunca exposta.
    mmr_before: Mapped[Decimal | None] = mapped_column(Numeric(10, 4), nullable=True)
    mmr_after: Mapped[Decimal | None] = mapped_column(Numeric(10, 4), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


__all__ = ["ELOS", "LENDA_ELO", "OpEvent", "PlayerSeasonOp"]
