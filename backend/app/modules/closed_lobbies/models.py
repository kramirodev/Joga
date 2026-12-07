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
    JSON,
    Boolean,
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
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow

COURT_TYPES = ("PUBLIC", "PRIVATE")
PAYMENT_SPLITS = ("OWNER_100", "OWNER_50", "ALL")
CLOSED_LOBBY_STATUSES = ("OPEN", "FULL", "COURT_PENDING", "CONFIRMED", "CANCELLED")
LEVELS = ("beginner", "intermediate", "advanced")

# Como o lobby fechado se comporta diante da fila casual (ADR 0081, fase 2B3).
# ``CLOSED`` é o padrão histórico e não aparece na fila; ``AUTO`` encaixa
# jogadores da fila casual direto; ``APPROVAL`` só permite pedido de entrada,
# aprovado pelo dono. Ranqueada nunca usa nenhum dos três.
QUEUE_JOIN_MODES = ("CLOSED", "AUTO", "APPROVAL")
JOIN_REQUEST_STATUSES = ("PENDING", "APPROVED", "DECLINED", "CANCELLED")

MIN_CLOSED_LOBBY_PLAYERS = 2

# Enquete de categoria (ADR 0056, Fase 2A). A categoria pública é a opção
# gratuita e sempre entra na cédula; as privadas vêm da tabela 2D vigente.
POLL_DURATION_MINUTES = 10
PUBLIC_CATEGORY = "PUBLIC"
POLL_STATUSES = ("OPEN", "EXECUTED")
POLL_DECISIONS = ("DECIDED", "NO_QUORUM", "NO_MAJORITY")
POLL_WHO_DECIDES = ("SYSTEM", "USERS")

# Fase 2B1: resultado da enquete aplicado e quadra concreta escolhida.
COURT_CHOOSERS = ("SYSTEM", "USERS")

# Fase 2B2: rateio em tickets depois da reserva da quadra privada. O prazo é
# curto e controlado pelo servidor; não existe cobrança em dinheiro neste fluxo.
SETTLEMENT_PAYMENT_WINDOW_MINUTES = 30
SETTLEMENT_STATUSES = ("PENDING", "PAID", "KICKED", "WAIVED")

# ADR 0083: cota solidária. A oferta é percentual do custo total, em passos de
# 5%, e o extra fica em hold até o settle. Nenhum ticket é transferido.
SHARE_OFFER_STEP_PERCENT = 5
SHARE_OFFER_STATUSES = ("ACTIVE", "WITHDRAWN", "VOIDED")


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
        CheckConstraint(
            "queue_join_mode IN ('CLOSED', 'AUTO', 'APPROVAL')",
            name="queue_join_mode_valid",
        ),
        CheckConstraint("scheduled_end_at > scheduled_start_at", name="time_order_valid"),
        CheckConstraint("duration_minutes > 0", name="duration_positive"),
        CheckConstraint("min_players >= 2", name="min_players_valid"),
        CheckConstraint("max_players >= min_players", name="max_players_valid"),
        CheckConstraint("max_players <= 40", name="max_players_ceiling"),
        CheckConstraint("max_players % 2 = 0", name="max_players_even"),
        CheckConstraint(
            "court_chooser IS NULL OR court_chooser IN ('SYSTEM', 'USERS')",
            name="court_chooser_valid",
        ),
        CheckConstraint(
            "(venue_id IS NULL AND space_id IS NULL) "
            "OR (venue_id IS NOT NULL AND space_id IS NOT NULL)",
            name="court_pair_valid",
        ),
        CheckConstraint(
            "booking_id IS NULL OR band_code <> 'PUBLIC'",
            name="public_court_no_booking",
        ),
        UniqueConstraint("poll_id", name="uq_closed_lobbies_poll"),
        Index("ix_closed_lobbies_status_start", "status", "scheduled_start_at"),
        Index("ix_closed_lobbies_format_status", "format_id", "status"),
        Index("ix_closed_lobbies_owner", "owner_id"),
        Index("ix_closed_lobbies_court_level", "court_type", "level"),
        Index("ix_closed_lobbies_booking", "booking_id"),
        Index(
            "ix_closed_lobbies_queue_mode",
            "queue_join_mode",
            "status",
            "scheduled_start_at",
        ),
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
    # Modo de entrada pela fila casual; nunca se aplica à fila ranqueada.
    queue_join_mode: Mapped[str] = mapped_column(
        String(10), nullable=False, default="CLOSED", server_default="CLOSED"
    )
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
    # Resultado da enquete aplicado e quadra concreta (ADR 0056 §2.5, Fase 2B1).
    # ``band_code`` aceita ``PUBLIC``; ``court_chooser`` diz quem escolheu a
    # quadra. Para categoria pública não existe reserva paga, logo ``booking_id``
    # fica nulo.
    poll_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    band_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    court_chooser: Mapped[str | None] = mapped_column(String(10), nullable=True)
    venue_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("organization_venues.id", ondelete="RESTRICT"), nullable=True
    )
    space_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("venue_spaces.id", ondelete="RESTRICT"), nullable=True
    )
    booking_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    court_selected_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Fase 2B2: prazo do rateio em tickets, fixado na escolha da quadra privada.
    payment_deadline: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ClosedLobbySettlement(Base):
    """Parte de cada participante no rateio da quadra privada (Fase 2B2).

    O total de tickets é congelado na escolha da quadra
    (``booking.tickets_per_seat * booking.seats``) e dividido conforme
    ``closed_lobbies.payment_split``. ``paid_tickets`` nunca passa de
    ``required_tickets``; o débito usa o saldo autoritativo de tickets do
    servidor e é idempotente pela chave do próprio settlement.
    """

    __tablename__ = "closed_lobby_settlements"
    __table_args__ = (
        CheckConstraint(
            "status IN ('PENDING', 'PAID', 'KICKED', 'WAIVED')",
            name="status_valid",
        ),
        CheckConstraint("required_tickets >= 0", name="required_non_negative"),
        CheckConstraint("paid_tickets >= 0", name="paid_non_negative"),
        CheckConstraint(
            "paid_tickets <= required_tickets",
            name="paid_within_required",
        ),
        UniqueConstraint("lobby_id", "user_id", name="uq_closed_lobby_settlements_user"),
        Index("ix_closed_lobby_settlements_lobby_status", "lobby_id", "status"),
        Index("ix_closed_lobby_settlements_user", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    lobby_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    required_tickets: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    paid_tickets: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="PENDING")
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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


class ClosedLobbyShareOffer(Base):
    """Oferta de cota solidária de um participante (ADR 0083).

    O percentual solicitado é sempre sobre o custo total congelado da quadra e
    em passos de 5%. O percentual/valor efetivo pode ser menor quando o cap das
    cotas alheias é atingido. O ``hold_ref_id`` aponta para o lote de holds de
    tickets da oferta; cada recálculo que muda o valor libera a referência
    antiga e cria uma nova, mantendo o vínculo auditável.
    """

    __tablename__ = "closed_lobby_share_offers"
    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE', 'WITHDRAWN', 'VOIDED')",
            name="status_valid",
        ),
        CheckConstraint(
            "requested_percent > 0 AND requested_percent <= 100",
            name="requested_percent_valid",
        ),
        CheckConstraint(
            "requested_percent % 5 = 0",
            name="requested_step_valid",
        ),
        CheckConstraint(
            "effective_percent >= 0 AND effective_percent <= 100",
            name="effective_percent_valid",
        ),
        CheckConstraint("effective_tickets >= 0", name="effective_non_negative"),
        CheckConstraint("held_tickets >= 0", name="held_non_negative"),
        CheckConstraint(
            "status <> 'WITHDRAWN' OR withdrawn_at IS NOT NULL",
            name="withdrawn_has_timestamp",
        ),
        CheckConstraint(
            "status <> 'VOIDED' OR voided_at IS NOT NULL",
            name="voided_has_timestamp",
        ),
        Index("ix_closed_lobby_share_offers_lobby_status", "lobby_id", "status"),
        Index("ix_closed_lobby_share_offers_user", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    lobby_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    requested_percent: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    effective_percent: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    effective_tickets: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    held_tickets: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    hold_ref_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default="ACTIVE", server_default="ACTIVE"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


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


class ClosedLobbyJoinRequest(Base):
    """Pedido de entrada em lobby com ``queue_join_mode = 'APPROVAL'``.

    O pedido nasce do jogador da fila casual e só o dono aprova ou recusa.
    Aprovar ocupa uma vaga pelas mesmas regras de ``join`` (limite e saldo de
    tickets da quadra privada); recusar e cancelar não tocam em participantes.
    Só existe um pedido ``PENDING`` por lobby/jogador, garantido também por
    índice único parcial.
    """

    __tablename__ = "closed_lobby_join_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED')",
            name="status_valid",
        ),
        Index(
            "uq_closed_lobby_join_requests_pending",
            "lobby_id",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'PENDING'"),
            sqlite_where=text("status = 'PENDING'"),
        ),
        Index("ix_closed_lobby_join_requests_lobby_status", "lobby_id", "status"),
        Index("ix_closed_lobby_join_requests_user", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    lobby_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default="PENDING", server_default="PENDING"
    )
    decided_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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


class ClosedLobbyPoll(Base):
    """Enquete de categoria de quadra de uma rodada (ADR 0056).

    A janela é controlada pelo servidor: ``closes_at`` é fixado na abertura e
    nunca é estendido. O estado, o quórum e o resultado são copiados para esta
    linha na apuração, para que a auditoria não dependa de recálculo. A
    garantia de uma enquete ativa por lobby é o índice único parcial em
    ``lobby_id`` restrito a ``status = 'OPEN'``.
    """

    __tablename__ = "closed_lobby_polls"
    __table_args__ = (
        CheckConstraint(
            "status IN ('OPEN', 'EXECUTED')",
            name="status_valid",
        ),
        CheckConstraint("closes_at > opened_at", name="window_order_valid"),
        CheckConstraint("participant_count >= 0", name="participant_count_non_negative"),
        CheckConstraint(
            "category_eligible_count >= 0",
            name="category_eligible_count_non_negative",
        ),
        CheckConstraint(
            "category_eligible_count <= participant_count",
            name="category_eligible_within_participants",
        ),
        CheckConstraint("category_quorum >= 1", name="category_quorum_positive"),
        CheckConstraint("who_decides_quorum >= 1", name="who_decides_quorum_positive"),
        CheckConstraint(
            "decision IS NULL OR decision IN ('DECIDED', 'NO_QUORUM', 'NO_MAJORITY')",
            name="decision_valid",
        ),
        CheckConstraint(
            "winning_who_decides IS NULL OR winning_who_decides IN ('SYSTEM', 'USERS')",
            name="winning_who_decides_valid",
        ),
        CheckConstraint(
            "(status = 'OPEN' AND executed_at IS NULL) "
            "OR (status = 'EXECUTED' AND executed_at IS NOT NULL)",
            name="execution_consistent",
        ),
        Index(
            "uq_closed_lobby_polls_active",
            "lobby_id",
            unique=True,
            postgresql_where=text("status = 'OPEN'"),
            sqlite_where=text("status = 'OPEN'"),
        ),
        Index("ix_closed_lobby_polls_lobby_opened", "lobby_id", "opened_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    lobby_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobbies.id", ondelete="CASCADE"), nullable=False
    )
    opened_by: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="OPEN")
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    closes_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    executed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    executed_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    participant_count: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    category_eligible_count: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    category_quorum: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    who_decides_quorum: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    category_votes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    who_decides_votes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    category_tally: Mapped[dict[str, int] | None] = mapped_column(JSON, nullable=True)
    who_decides_tally: Mapped[dict[str, int] | None] = mapped_column(JSON, nullable=True)
    decision: Mapped[str | None] = mapped_column(String(20), nullable=True)
    winning_category: Mapped[str | None] = mapped_column(String(40), nullable=True)
    winning_who_decides: Mapped[str | None] = mapped_column(String(10), nullable=True)
    reason: Mapped[str | None] = mapped_column(String(40), nullable=True)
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


class ClosedLobbyPollOption(Base):
    """Cédula congelada da rodada: código, rótulo e tickets por vaga."""

    __tablename__ = "closed_lobby_poll_options"
    __table_args__ = (
        UniqueConstraint(
            "poll_id",
            "code",
            name="uq_closed_lobby_poll_options_code",
        ),
        CheckConstraint("tickets_per_seat >= 0", name="tickets_non_negative"),
        CheckConstraint(
            "(code = 'PUBLIC' AND tickets_per_seat = 0 AND pricing_band_id IS NULL) "
            "OR (code <> 'PUBLIC' AND tickets_per_seat > 0 "
            "AND pricing_band_id IS NOT NULL)",
            name="public_or_ticketed",
        ),
        Index("ix_closed_lobby_poll_options_poll_position", "poll_id", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    poll_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobby_polls.id", ondelete="CASCADE"), nullable=False
    )
    code: Mapped[str] = mapped_column(String(40), nullable=False)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    tickets_per_seat: Mapped[int] = mapped_column(Integer, nullable=False)
    pricing_band_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("pricing_bands.id", ondelete="RESTRICT"), nullable=True
    )
    position: Mapped[int] = mapped_column(SmallInteger, nullable=False)


class ClosedLobbyPollEligible(Base):
    """Elegíveis congelados na abertura, com o denominador de cada pergunta.

    A pergunta de categoria exclui quem não consegue pagar nenhuma categoria;
    como a pública gratuita sempre está na cédula, neste formato todos os
    participantes ativos são elegíveis para a categoria. A pergunta "quem
    decide" usa todos os participantes. O congelamento impede que entrada ou
    saída no meio da janela altere o quórum.
    """

    __tablename__ = "closed_lobby_poll_eligible"

    poll_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobby_polls.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    category_eligible: Mapped[bool] = mapped_column(Boolean, nullable=False)
    who_decides_eligible: Mapped[bool] = mapped_column(Boolean, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


class ClosedLobbyPollVote(Base):
    """Voto declarado do participante; um por rodada, substituível na janela."""

    __tablename__ = "closed_lobby_poll_votes"
    __table_args__ = (
        UniqueConstraint("poll_id", "user_id", name="uq_closed_lobby_poll_votes_user"),
        CheckConstraint(
            "who_decides IN ('SYSTEM', 'USERS')",
            name="who_decides_valid",
        ),
        CheckConstraint("length(category_code) > 0", name="category_code_present"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    poll_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("closed_lobby_polls.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    category_code: Mapped[str] = mapped_column(String(40), nullable=False)
    who_decides: Mapped[str] = mapped_column(String(10), nullable=False)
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
