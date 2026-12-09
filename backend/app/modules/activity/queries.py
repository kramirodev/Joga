"""Consultas do read model de eventos de negócio (somente leitura).

Cada fonte é uma tabela append-only (ou uma coluna de tempo confiável) do
schema existente. As fontes são unidas em SQL e paginadas por
``(occurred_at desc, id desc)`` com cursor opaco em base64. Nada aqui escreve
no banco nem expõe PII: ``summary`` vem de um mapa fixo em pt-BR e
``properties`` só carrega códigos estáveis (estados, motivos, decisões).
"""

from __future__ import annotations

import base64
import binascii
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import String, and_, case, cast, func, literal, or_, select, union_all
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from app.modules.activity.schemas import ActivityEvent, ActivityEventPage
from app.modules.bookings.models import BookingEvent, BookingParticipant
from app.modules.closed_lobbies.models import ClosedLobby
from app.modules.identity.clock import ensure_utc
from app.modules.matches.models import Match, MatchParticipant, MatchStateTransition
from app.modules.matchmaking.models import Lobby, LobbyParticipant, QueueEntry
from app.modules.results.models import MatchDispute, MatchResultDecision, MatchResultReview

REASON_CODE_PATTERN = re.compile(r"^[a-z0-9_.:-]{1,80}$")
EVENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9:._-]{1,200}$")

MATCH_TYPES = frozenset(
    {
        "match.pending_confirmation",
        "match.ready",
        "match.in_progress",
        "match.result_pending",
        "match.finalized",
        "match.disputed",
        "match.voided",
        "match.cancelled",
        "match.expired",
    }
)
BOOKING_TYPES = frozenset(
    {
        "booking.created",
        "booking.requested",
        "booking.accepted",
        "booking.payment_opened",
        "booking.confirmed",
        "booking.declined",
        "booking.cancelled",
        "booking.completed",
        "booking.substituting",
        "booking.substitution_applied",
        "booking.participant_substituted",
        "participant.confirmed",
        "participant.declined",
        "participant.left",
        "participant.no_show",
        "participant.replaced",
        "participant.removed",
        "participant.waived",
        "participant.settled_with_tickets",
        "payment.simulated",
        "payment.confirmed",
        "payment.refunded",
        "payment.failed",
        "substitution.assigned",
        "t1.expired",
        "t2.expired",
        "t3.expired",
    }
)
QUEUE_TYPES = frozenset(
    {
        "queue.entry_created",
        "queue.entry_matched",
        "queue.entry_cancelled",
        "queue.entry_expired",
    }
)
LOBBY_TYPES = frozenset({"lobby.created", "lobby.participant_joined"})
CLOSED_LOBBY_TYPES = frozenset({"closed_lobby.created", "closed_lobby.cancelled"})
PARTICIPANT_TYPES = frozenset(
    {"participant.invited", "participant.confirmed", "participant.checked_in"}
)
PRESENCE_TYPES = frozenset({"presence.checked_in", "presence.confirmed"})
DISPUTE_TYPES = frozenset({"dispute.opened", "dispute.closed"})
RESULT_TYPES = frozenset({"result.decision"})
REVIEW_TYPES = frozenset({"review.opened", "review.resolved"})

SOURCE_TYPES: dict[str, frozenset[str]] = {
    "match": MATCH_TYPES,
    "booking": BOOKING_TYPES,
    "queue": QUEUE_TYPES,
    "lobby": LOBBY_TYPES,
    "closed_lobby": CLOSED_LOBBY_TYPES,
    "participant": PARTICIPANT_TYPES,
    "presence": PRESENCE_TYPES,
    "dispute": DISPUTE_TYPES,
    "result": RESULT_TYPES,
    "review": REVIEW_TYPES,
}
SUPPORTED_SOURCES = frozenset(SOURCE_TYPES)
SUPPORTED_TYPES = frozenset().union(*SOURCE_TYPES.values())
TYPE_SOURCES: dict[str, frozenset[str]] = {
    event_type: frozenset(source for source, types in SOURCE_TYPES.items() if event_type in types)
    for event_type in SUPPORTED_TYPES
}

_SUMMARY: dict[str, str] = {
    "match.pending_confirmation": "Partida criada",
    "match.ready": "Partida pronta para começar",
    "match.in_progress": "Partida iniciada",
    "match.result_pending": "Partida aguardando resultado",
    "match.finalized": "Partida finalizada",
    "match.disputed": "Partida em disputa",
    "match.voided": "Partida anulada",
    "match.cancelled": "Partida cancelada",
    "match.expired": "Partida expirada",
    "booking.created": "Reserva criada",
    "booking.requested": "Reserva solicitada",
    "booking.accepted": "Reserva aceita pelo estabelecimento",
    "booking.payment_opened": "Pagamento da reserva aberto",
    "booking.confirmed": "Reserva confirmada",
    "booking.declined": "Reserva recusada pelo estabelecimento",
    "booking.cancelled": "Reserva cancelada",
    "booking.completed": "Reserva concluída",
    "booking.substituting": "Reserva em substituição",
    "booking.substitution_applied": "Substituição aplicada à reserva",
    "booking.participant_substituted": "Participante substituído na reserva",
    "participant.invited": "Participante convidado",
    "participant.confirmed": "Participante confirmou presença",
    "participant.checked_in": "Check-in do participante realizado",
    "participant.declined": "Participante recusou a participação",
    "participant.left": "Participante desistiu",
    "participant.no_show": "Participante não compareceu",
    "participant.replaced": "Participante substituído",
    "participant.removed": "Participante removido",
    "participant.waived": "Cobrança do participante dispensada",
    "participant.settled_with_tickets": "Participante pagou com tickets",
    "payment.simulated": "Pagamento simulado",
    "payment.confirmed": "Pagamento confirmado",
    "payment.refunded": "Pagamento reembolsado",
    "payment.failed": "Pagamento falhou",
    "substitution.assigned": "Substituto designado",
    "t1.expired": "Confirmação de participantes expirada",
    "t2.expired": "Solicitação de reserva expirada",
    "t3.expired": "Reserva cancelada por falta de pagamento",
    "queue.entry_created": "Entrada na fila criada",
    "queue.entry_matched": "Entrada na fila encontrou partida",
    "queue.entry_cancelled": "Entrada na fila cancelada",
    "queue.entry_expired": "Entrada na fila expirada",
    "lobby.created": "Lobby criado",
    "lobby.participant_joined": "Participante entrou no lobby",
    "closed_lobby.created": "Lobby fechado criado",
    "closed_lobby.cancelled": "Lobby fechado cancelado",
    "presence.checked_in": "Pré-check-in do participante realizado",
    "presence.confirmed": "Presença do participante confirmada",
    "dispute.opened": "Disputa de resultado aberta",
    "dispute.closed": "Disputa de resultado encerrada",
    "result.decision": "Decisão de resultado registrada",
    "review.opened": "Revisão de resultado aberta",
    "review.resolved": "Revisão de resultado resolvida",
}

_PROPERTY_KEYS: dict[str, tuple[str | None, str | None, str | None]] = {
    "match": ("from_state", "to_state", "reason_code"),
    "booking": ("from_status", "to_status", None),
    "queue": ("reason", "mode", "status"),
    "lobby": ("origin", "mode", None),
    "lobby.participant_joined": ("team", "level", None),
    "lobby_member": ("team", "level", None),
    "closed_lobby": ("court_type", "payment_split", "level"),
    "participant": ("team", "status", "is_substitute"),
    "presence": (None, None, None),
    "dispute": ("reason", None, None),
    "result": ("decision", "outcome", "origin"),
    "review": ("reason", None, None),
}

_FALLBACK_SUMMARY = {
    "match": "Evento de partida",
    "booking": "Evento de reserva",
    "queue": "Evento de fila",
    "lobby": "Evento de lobby",
    "lobby_member": "Evento de participante de lobby",
    "closed_lobby": "Evento de lobby fechado",
    "participant": "Evento de participante",
    "presence": "Evento de presença",
    "dispute": "Evento de disputa",
    "result": "Evento de resultado",
    "review": "Evento de revisão",
}


class InvalidCursor(ValueError):
    """Cursor de paginação malformado."""


@dataclass(frozen=True, slots=True)
class ActivityFilters:
    source: str | None = None
    type: str | None = None
    from_at: datetime | None = None
    to_at: datetime | None = None
    entity_id: uuid.UUID | None = None


def encode_cursor(moment: datetime, event_id: str) -> str:
    raw = f"{ensure_utc(moment).isoformat()}|{event_id}".encode()
    return base64.urlsafe_b64encode(raw).decode("ascii")


def decode_cursor(value: str) -> tuple[datetime, str]:
    try:
        raw = base64.urlsafe_b64decode(value.encode("ascii")).decode("utf-8")
        moment_text, event_id = raw.rsplit("|", 1)
        moment = datetime.fromisoformat(moment_text)
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise InvalidCursor("cursor inválido") from exc
    if moment.tzinfo is None or not EVENT_ID_PATTERN.fullmatch(event_id):
        raise InvalidCursor("cursor inválido")
    return ensure_utc(moment), event_id


def _time_clauses(column: Any, filters: ActivityFilters) -> list[Any]:
    clauses: list[Any] = []
    if filters.from_at is not None:
        clauses.append(column >= ensure_utc(filters.from_at))
    if filters.to_at is not None:
        clauses.append(column <= ensure_utc(filters.to_at))
    return clauses


def _string_id(prefix: str, column: Any, suffix: str = "") -> Any:
    canonical = func.replace(cast(column, String), literal("-"), literal(""))
    expression = literal(prefix, String) + canonical
    if suffix:
        expression = expression + literal(suffix, String)
    return expression


def _null_string() -> Any:
    return literal(None, String)


def _match_select(filters: ActivityFilters) -> Select[Any]:
    statement = (
        select(
            _string_id("match:", MatchStateTransition.id).label("id"),
            literal("match", String).label("source"),
            (literal("match.", String) + func.lower(MatchStateTransition.to_state)).label("type"),
            MatchStateTransition.created_at.label("occurred_at"),
            cast(MatchStateTransition.match_id, String).label("entity_id"),
            cast(Match.lobby_id, String).label("related_id"),
            MatchStateTransition.from_state.label("attr1"),
            MatchStateTransition.to_state.label("attr2"),
            MatchStateTransition.reason.label("attr3"),
        )
        .join(Match, Match.id == MatchStateTransition.match_id)
        .where(*_time_clauses(MatchStateTransition.created_at, filters))
    )
    if filters.type is not None:
        statement = statement.where(
            (literal("match.", String) + func.lower(MatchStateTransition.to_state)) == filters.type
        )
    if filters.entity_id is not None:
        statement = statement.where(
            or_(
                MatchStateTransition.match_id == filters.entity_id,
                Match.lobby_id == filters.entity_id,
            )
        )
    return statement


def _booking_select(filters: ActivityFilters) -> Select[Any]:
    statement = select(
        _string_id("booking:", BookingEvent.id).label("id"),
        literal("booking", String).label("source"),
        BookingEvent.event_type.label("type"),
        BookingEvent.created_at.label("occurred_at"),
        cast(BookingEvent.booking_id, String).label("entity_id"),
        _null_string().label("related_id"),
        BookingEvent.from_status.label("attr1"),
        BookingEvent.to_status.label("attr2"),
        _null_string().label("attr3"),
    ).where(*_time_clauses(BookingEvent.created_at, filters))
    if filters.type is not None:
        statement = statement.where(BookingEvent.event_type == filters.type)
    if filters.entity_id is not None:
        statement = statement.where(BookingEvent.booking_id == filters.entity_id)
    return statement


def _queue_select(
    event_type: str,
    occurred_at: Any,
    *extra_clauses: Any,
) -> Select[Any]:
    suffix = event_type.removeprefix("queue.")
    status_at_event: Any
    if event_type == "queue.entry_created":
        # O status pode ter mudado depois; ``created_at`` não fixa o status.
        status_at_event = _null_string()
    else:
        status_at_event = literal(suffix, String)
    return select(
        _string_id("queue:", QueueEntry.id, f":{suffix}").label("id"),
        literal("queue", String).label("source"),
        literal(event_type, String).label("type"),
        occurred_at.label("occurred_at"),
        cast(QueueEntry.id, String).label("entity_id"),
        cast(QueueEntry.lobby_id, String).label("related_id"),
        QueueEntry.close_reason.label("attr1"),
        QueueEntry.mode.label("attr2"),
        status_at_event.label("attr3"),
    ).where(*extra_clauses)


def _queue_selects(filters: ActivityFilters) -> list[Select[Any]]:
    definitions = [
        (
            "queue.entry_created",
            QueueEntry.created_at,
            [*_time_clauses(QueueEntry.created_at, filters)],
        ),
        (
            "queue.entry_matched",
            QueueEntry.matched_at,
            [
                QueueEntry.matched_at.is_not(None),
                *_time_clauses(QueueEntry.matched_at, filters),
            ],
        ),
        (
            "queue.entry_cancelled",
            QueueEntry.closed_at,
            [
                QueueEntry.status == "cancelled",
                QueueEntry.closed_at.is_not(None),
                *_time_clauses(QueueEntry.closed_at, filters),
            ],
        ),
        (
            "queue.entry_expired",
            QueueEntry.closed_at,
            [
                QueueEntry.status == "expired",
                QueueEntry.closed_at.is_not(None),
                *_time_clauses(QueueEntry.closed_at, filters),
            ],
        ),
    ]
    selects = [
        _queue_select(event_type, occurred_at, *clauses)
        for event_type, occurred_at, clauses in definitions
        if filters.type is None or filters.type == event_type
    ]
    if filters.entity_id is not None:
        entity = filters.entity_id
        selects = [
            item.where(
                or_(
                    QueueEntry.id == entity,
                    QueueEntry.lobby_id == entity,
                    QueueEntry.closed_lobby_id == entity,
                )
            )
            for item in selects
        ]
    return selects


def _lobby_select(filters: ActivityFilters) -> Select[Any]:
    statement = select(
        _string_id("lobby:", Lobby.id, ":created").label("id"),
        literal("lobby", String).label("source"),
        literal("lobby.created", String).label("type"),
        Lobby.created_at.label("occurred_at"),
        cast(Lobby.id, String).label("entity_id"),
        cast(Lobby.venue_id, String).label("related_id"),
        Lobby.origin.label("attr1"),
        Lobby.mode.label("attr2"),
        # ``status`` é mutável; no evento de criação não há status histórico.
        _null_string().label("attr3"),
    ).where(*_time_clauses(Lobby.created_at, filters))
    if filters.entity_id is not None:
        statement = statement.where(
            or_(Lobby.id == filters.entity_id, Lobby.venue_id == filters.entity_id)
        )
    return statement


def _lobby_member_select(filters: ActivityFilters) -> Select[Any]:
    statement = select(
        _string_id("lobby_member:", LobbyParticipant.id, ":participant_joined").label("id"),
        literal("lobby", String).label("source"),
        literal("lobby.participant_joined", String).label("type"),
        LobbyParticipant.created_at.label("occurred_at"),
        cast(LobbyParticipant.lobby_id, String).label("entity_id"),
        cast(LobbyParticipant.id, String).label("related_id"),
        cast(LobbyParticipant.team, String).label("attr1"),
        LobbyParticipant.level.label("attr2"),
        _null_string().label("attr3"),
    ).where(*_time_clauses(LobbyParticipant.created_at, filters))
    if filters.entity_id is not None:
        statement = statement.where(
            or_(
                LobbyParticipant.lobby_id == filters.entity_id,
                LobbyParticipant.id == filters.entity_id,
            )
        )
    return statement


def _lobby_selects(filters: ActivityFilters) -> list[Select[Any]]:
    statements: list[Select[Any]] = []
    if filters.type is None or filters.type == "lobby.created":
        statements.append(_lobby_select(filters))
    if filters.type is None or filters.type == "lobby.participant_joined":
        statements.append(_lobby_member_select(filters))
    return statements


def _closed_lobby_select(
    event_type: str,
    occurred_at: Any,
    *extra_clauses: Any,
) -> Select[Any]:
    suffix = event_type.rsplit(".", 1)[1]
    return select(
        _string_id("closed_lobby:", ClosedLobby.id, f":{suffix}").label("id"),
        literal("closed_lobby", String).label("source"),
        literal(event_type, String).label("type"),
        occurred_at.label("occurred_at"),
        cast(ClosedLobby.id, String).label("entity_id"),
        cast(ClosedLobby.venue_id, String).label("related_id"),
        ClosedLobby.court_type.label("attr1"),
        ClosedLobby.payment_split.label("attr2"),
        ClosedLobby.level.label("attr3"),
    ).where(*extra_clauses)


def _closed_lobby_selects(filters: ActivityFilters) -> list[Select[Any]]:
    definitions = [
        (
            "closed_lobby.created",
            ClosedLobby.created_at,
            [*_time_clauses(ClosedLobby.created_at, filters)],
        ),
        (
            "closed_lobby.cancelled",
            ClosedLobby.cancelled_at,
            [
                ClosedLobby.cancelled_at.is_not(None),
                *_time_clauses(ClosedLobby.cancelled_at, filters),
            ],
        ),
    ]
    selects = [
        _closed_lobby_select(event_type, occurred_at, *clauses)
        for event_type, occurred_at, clauses in definitions
        if filters.type is None or filters.type == event_type
    ]
    if filters.entity_id is not None:
        entity = filters.entity_id
        selects = [
            item.where(or_(ClosedLobby.id == entity, ClosedLobby.venue_id == entity))
            for item in selects
        ]
    return selects


def _participant_select(
    event_type: str,
    occurred_at: Any,
    status: str,
    *extra_clauses: Any,
) -> Select[Any]:
    return select(
        _string_id("participant:", MatchParticipant.id, f":{event_type.rsplit('.', 1)[1]}").label(
            "id"
        ),
        literal("participant", String).label("source"),
        literal(event_type, String).label("type"),
        occurred_at.label("occurred_at"),
        cast(MatchParticipant.match_id, String).label("entity_id"),
        cast(MatchParticipant.id, String).label("related_id"),
        cast(MatchParticipant.team, String).label("attr1"),
        literal(status, String).label("attr2"),
        case(
            (MatchParticipant.is_substitute.is_(True), literal("true", String)),
            else_=literal("false", String),
        ).label("attr3"),
    ).where(*extra_clauses)


def _participant_selects(filters: ActivityFilters) -> list[Select[Any]]:
    definitions = [
        (
            "participant.invited",
            MatchParticipant.invited_at,
            "invited",
            [*_time_clauses(MatchParticipant.invited_at, filters)],
        ),
        (
            "participant.confirmed",
            MatchParticipant.confirmed_at,
            "confirmed",
            [
                MatchParticipant.confirmed_at.is_not(None),
                *_time_clauses(MatchParticipant.confirmed_at, filters),
            ],
        ),
        (
            "participant.checked_in",
            MatchParticipant.checked_in_at,
            "checked_in",
            [
                MatchParticipant.checked_in_at.is_not(None),
                *_time_clauses(MatchParticipant.checked_in_at, filters),
            ],
        ),
    ]
    selects = [
        _participant_select(event_type, occurred_at, status, *clauses)
        for event_type, occurred_at, status, clauses in definitions
        if filters.type is None or filters.type == event_type
    ]
    if filters.entity_id is not None:
        entity = filters.entity_id
        selects = [
            item.where(or_(MatchParticipant.match_id == entity, MatchParticipant.id == entity))
            for item in selects
        ]
    return selects


def _presence_select(
    event_type: str,
    occurred_at: Any,
    *extra_clauses: Any,
) -> Select[Any]:
    suffix = event_type.rsplit(".", 1)[1]
    return select(
        _string_id("presence:", BookingParticipant.id, f":{suffix}").label("id"),
        literal("presence", String).label("source"),
        literal(event_type, String).label("type"),
        occurred_at.label("occurred_at"),
        cast(BookingParticipant.booking_id, String).label("entity_id"),
        cast(BookingParticipant.id, String).label("related_id"),
        _null_string().label("attr1"),
        _null_string().label("attr2"),
        _null_string().label("attr3"),
    ).where(*extra_clauses)


def _presence_selects(filters: ActivityFilters) -> list[Select[Any]]:
    definitions = [
        (
            "presence.checked_in",
            BookingParticipant.pre_checked_in_at,
            [
                BookingParticipant.pre_checked_in_at.is_not(None),
                *_time_clauses(BookingParticipant.pre_checked_in_at, filters),
            ],
        ),
        (
            "presence.confirmed",
            BookingParticipant.presence_confirmed_at,
            [
                BookingParticipant.presence_status == "PRESENT",
                BookingParticipant.presence_confirmed_at.is_not(None),
                *_time_clauses(BookingParticipant.presence_confirmed_at, filters),
            ],
        ),
    ]
    selects = [
        _presence_select(event_type, occurred_at, *clauses)
        for event_type, occurred_at, clauses in definitions
        if filters.type is None or filters.type == event_type
    ]
    if filters.entity_id is not None:
        entity = filters.entity_id
        selects = [
            item.where(
                or_(
                    BookingParticipant.booking_id == entity,
                    BookingParticipant.id == entity,
                )
            )
            for item in selects
        ]
    return selects


def _dispute_select(
    event_type: str,
    occurred_at: Any,
    *extra_clauses: Any,
) -> Select[Any]:
    return select(
        _string_id("dispute:", MatchDispute.id, f":{event_type.rsplit('.', 1)[1]}").label("id"),
        literal("dispute", String).label("source"),
        literal(event_type, String).label("type"),
        occurred_at.label("occurred_at"),
        cast(MatchDispute.match_id, String).label("entity_id"),
        cast(MatchDispute.id, String).label("related_id"),
        MatchDispute.reason.label("attr1"),
        _null_string().label("attr2"),
        _null_string().label("attr3"),
    ).where(*extra_clauses)


def _dispute_selects(filters: ActivityFilters) -> list[Select[Any]]:
    definitions = [
        (
            "dispute.opened",
            MatchDispute.opened_at,
            [*_time_clauses(MatchDispute.opened_at, filters)],
        ),
        (
            "dispute.closed",
            MatchDispute.closed_at,
            [
                MatchDispute.closed_at.is_not(None),
                *_time_clauses(MatchDispute.closed_at, filters),
            ],
        ),
    ]
    selects = [
        _dispute_select(event_type, occurred_at, *clauses)
        for event_type, occurred_at, clauses in definitions
        if filters.type is None or filters.type == event_type
    ]
    if filters.entity_id is not None:
        entity = filters.entity_id
        selects = [
            item.where(or_(MatchDispute.match_id == entity, MatchDispute.id == entity))
            for item in selects
        ]
    return selects


def _result_select(filters: ActivityFilters) -> Select[Any]:
    statement = select(
        _string_id("result:", MatchResultDecision.id).label("id"),
        literal("result", String).label("source"),
        literal("result.decision", String).label("type"),
        MatchResultDecision.created_at.label("occurred_at"),
        cast(MatchResultDecision.match_id, String).label("entity_id"),
        cast(MatchResultDecision.id, String).label("related_id"),
        MatchResultDecision.decision.label("attr1"),
        MatchResultDecision.outcome.label("attr2"),
        MatchResultDecision.origin.label("attr3"),
    ).where(*_time_clauses(MatchResultDecision.created_at, filters))
    if filters.entity_id is not None:
        statement = statement.where(
            or_(
                MatchResultDecision.match_id == filters.entity_id,
                MatchResultDecision.id == filters.entity_id,
            )
        )
    return statement


def _review_select(
    event_type: str,
    occurred_at: Any,
    *extra_clauses: Any,
) -> Select[Any]:
    return select(
        _string_id("review:", MatchResultReview.id, f":{event_type.rsplit('.', 1)[1]}").label("id"),
        literal("review", String).label("source"),
        literal(event_type, String).label("type"),
        occurred_at.label("occurred_at"),
        cast(MatchResultReview.match_id, String).label("entity_id"),
        cast(MatchResultReview.id, String).label("related_id"),
        MatchResultReview.reason.label("attr1"),
        _null_string().label("attr2"),
        _null_string().label("attr3"),
    ).where(*extra_clauses)


def _review_selects(filters: ActivityFilters) -> list[Select[Any]]:
    definitions = [
        (
            "review.opened",
            MatchResultReview.created_at,
            [*_time_clauses(MatchResultReview.created_at, filters)],
        ),
        (
            "review.resolved",
            MatchResultReview.resolved_at,
            [
                MatchResultReview.resolved_at.is_not(None),
                *_time_clauses(MatchResultReview.resolved_at, filters),
            ],
        ),
    ]
    selects = [
        _review_select(event_type, occurred_at, *clauses)
        for event_type, occurred_at, clauses in definitions
        if filters.type is None or filters.type == event_type
    ]
    if filters.entity_id is not None:
        entity = filters.entity_id
        selects = [
            item.where(or_(MatchResultReview.match_id == entity, MatchResultReview.id == entity))
            for item in selects
        ]
    return selects


def _selected_sources(filters: ActivityFilters) -> frozenset[str]:
    if filters.source is not None:
        return frozenset({filters.source})
    if filters.type is not None:
        return TYPE_SOURCES.get(filters.type, frozenset())
    return SUPPORTED_SOURCES


def _statements(filters: ActivityFilters) -> list[Select[Any]]:
    sources = _selected_sources(filters)
    statements: list[Select[Any]] = []
    if "match" in sources:
        statements.append(_match_select(filters))
    if "booking" in sources:
        statements.append(_booking_select(filters))
    if "queue" in sources:
        statements.extend(_queue_selects(filters))
    if "lobby" in sources:
        statements.extend(_lobby_selects(filters))
    if "closed_lobby" in sources:
        statements.extend(_closed_lobby_selects(filters))
    if "participant" in sources:
        statements.extend(_participant_selects(filters))
    if "presence" in sources:
        statements.extend(_presence_selects(filters))
    if "dispute" in sources:
        statements.extend(_dispute_selects(filters))
    if "result" in sources:
        statements.append(_result_select(filters))
    if "review" in sources:
        statements.extend(_review_selects(filters))
    return statements


def _clean_reason(value: Any) -> str | None:
    if isinstance(value, str) and REASON_CODE_PATTERN.fullmatch(value):
        return value
    return None


def _properties(event_type: str, source: str, attrs: tuple[Any, Any, Any]) -> dict[str, Any]:
    keys = _PROPERTY_KEYS.get(event_type, _PROPERTY_KEYS[source])
    properties: dict[str, Any] = {}
    for key, value in zip(keys, attrs, strict=True):
        if key is None or value is None:
            continue
        if key == "reason_code":
            cleaned = _clean_reason(value)
            if cleaned is not None:
                properties[key] = cleaned
            continue
        if isinstance(value, str) and len(value) > 120:
            continue
        properties[key] = value
    return properties


def _canonical_id(value: Any) -> str:
    text = str(value)
    try:
        return str(uuid.UUID(text))
    except ValueError:
        return text


def _normalize(row: Any) -> ActivityEvent:
    entity_ids = [_canonical_id(row.entity_id)]
    if row.related_id is not None:
        related = _canonical_id(row.related_id)
        if related not in entity_ids:
            entity_ids.append(related)
    return ActivityEvent(
        id=str(row.id),
        source=str(row.source),
        type=str(row.type),
        occurred_at=ensure_utc(row.occurred_at),
        summary=_SUMMARY.get(str(row.type), _FALLBACK_SUMMARY[str(row.source)]),
        entity_ids=entity_ids,
        properties=_properties(str(row.type), str(row.source), (row.attr1, row.attr2, row.attr3)),
    )


def list_events(
    session: Session,
    filters: ActivityFilters,
    *,
    limit: int,
    cursor: tuple[datetime, str] | None = None,
) -> ActivityEventPage:
    """Retorna uma página sem sobreposição entre chamadas consecutivas."""

    rows: list[Any] = []
    statements = _statements(filters)
    if statements:
        events = union_all(*statements).subquery("activity_events")
        query = select(
            events.c.id,
            events.c.source,
            events.c.type,
            events.c.occurred_at,
            events.c.entity_id,
            events.c.related_id,
            events.c.attr1,
            events.c.attr2,
            events.c.attr3,
        )
        if cursor is not None:
            moment, event_id = cursor
            query = query.where(
                or_(
                    events.c.occurred_at < moment,
                    and_(events.c.occurred_at == moment, events.c.id < event_id),
                )
            )
        query = query.order_by(events.c.occurred_at.desc(), events.c.id.desc()).limit(limit + 1)
        rows = list(session.execute(query).all())

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    normalized = [_normalize(row) for row in page_rows]
    next_cursor = None
    if has_more and normalized:
        last = normalized[-1]
        next_cursor = encode_cursor(last.occurred_at, last.id)
    return ActivityEventPage(events=normalized, next_cursor=next_cursor)


__all__ = [
    "ActivityFilters",
    "InvalidCursor",
    "SOURCE_TYPES",
    "SUPPORTED_SOURCES",
    "SUPPORTED_TYPES",
    "decode_cursor",
    "encode_cursor",
    "list_events",
]
