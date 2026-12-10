"""Agregações do painel ``/admin/insights`` (somente leitura).

Princípios desta fatia:

- **PostgreSQL é a fonte.** Nenhum cartão lê PostHog: a instrumentação ainda
  não existe, então ``activated_users`` retorna ``available:false``.
- **Nada é inventado.** Um filtro que a base do cartão não consegue honrar
  (por exemplo ``city`` para a fila, que só guarda coordenadas) devolve
  ``available:false`` + ``reason:"filter_not_supported"`` em vez de um número
  sem o filtro aplicado.
- **Sem PII.** As consultas retornam apenas contagens, somas, taxas e
  percentis; ``user_id`` nunca sai do banco.
- **GMV e receita são conceitos distintos.** ``gmv_cents`` soma
  ``bookings.total_cents``; ``joga_revenue_cents`` soma ``bookings.fee_cents``
  (a taxa JOGA congelada na reserva).

Janela: ``[from, to)``, sempre em UTC. ``to`` não entra na contagem.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.modules.bookings.models import Booking
from app.modules.closed_lobbies.models import ClosedLobby
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import User
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.organizations.models import OrganizationVenue
from app.modules.passes.models import PassSubscription
from app.modules.profile.models import Sport, SportFormat, UserRegion, Venue
from app.modules.tickets.models import TicketLedgerEntry, TicketLot, TicketPurchase

CardSource = Literal["postgres", "posthog"]
CardValue = int | float | dict[str, int] | None

# Reservas confirmadas que depois foram canceladas não entram em GMV/receita
# nem na contagem de reservas confirmadas: o fato econômico não se sustentou.
NOT_CONFIRMED_STATUSES = (
    "DECLINED",
    "EXPIRED",
    "CANCELLED",
    "CANCELLED_BY_VENUE",
    "CANCELLED_BY_PLAYER",
)
CANCELLATION_STATUSES = ("CANCELLED", "CANCELLED_BY_VENUE", "CANCELLED_BY_PLAYER")
PRESENCE_EXPECTED_STATUSES = ("checked_in", "no_show")


class InvalidPeriod(ValueError):
    """``from`` não é anterior a ``to``."""


class UnknownSport(ValueError):
    """Slug/UUID de esporte inexistente no catálogo."""


@dataclass(frozen=True)
class Card:
    """Cartão do topo do painel, no contrato da spec."""

    key: str
    label: str
    value: CardValue
    unit: str
    source: CardSource
    available: bool
    definition: str
    reason: str | None = None


@dataclass(frozen=True)
class Overview:
    """Resultado agregado de uma janela/filtros."""

    start: datetime
    end: datetime
    generated_at: datetime
    sport: str | None
    city: str | None
    mode: str | None
    cards: list[Card]


@dataclass(frozen=True)
class _Scope:
    session: Session
    start: datetime
    end: datetime
    now: datetime
    sport: str | None
    city: str | None
    city_lower: str | None
    mode: str | None
    sport_id: uuid.UUID | None


def _in_window(column: Any, start: datetime, end: datetime) -> Any:
    return (column >= start) & (column < end)


def _resolve_sport(session: Session, value: str) -> uuid.UUID:
    slug = value.strip().lower()
    try:
        identifier = uuid.UUID(slug)
    except ValueError:
        identifier = None
    conditions = [func.lower(Sport.slug) == slug]
    if identifier is not None:
        conditions.append(Sport.id == identifier)
    sport_id = session.scalar(select(Sport.id).where(or_(*conditions)))
    if sport_id is None:
        raise UnknownSport(value)
    return uuid.UUID(str(sport_id))


def _has_unsupported_filter(scope: _Scope, supported: frozenset[str]) -> bool:
    requested = (("sport", scope.sport), ("city", scope.city), ("mode", scope.mode))
    return any(value is not None and name not in supported for name, value in requested)


# ---------------------------------------------------------------------------
# Partidas / presença
# ---------------------------------------------------------------------------


def _apply_match_dimensions(statement: Any, scope: _Scope) -> Any:
    """Aplica esporte/cidade/modo a uma consulta que já junta as duas origens.

    A partida vem de ``lobbies`` (matchmaking) ou de ``closed_lobbies`` (lobby
    fechado). Formato e cidade são resolvidos por ``coalesce``/``or`` entre as
    duas fontes, sem duplicar a linha da partida.
    """

    if scope.sport_id is not None:
        statement = statement.join(
            SportFormat,
            SportFormat.id == func.coalesce(Lobby.format_id, ClosedLobby.format_id),
        ).where(SportFormat.sport_id == scope.sport_id)
    if scope.city_lower is not None:
        statement = (
            statement.outerjoin(Venue, Venue.id == Lobby.venue_id)
            .outerjoin(OrganizationVenue, OrganizationVenue.id == ClosedLobby.venue_id)
            .where(
                or_(
                    func.lower(Venue.city) == scope.city_lower,
                    func.lower(OrganizationVenue.city) == scope.city_lower,
                )
            )
        )
    if scope.mode is not None:
        if scope.mode == "casual":
            # O lobby fechado é sempre casual (nunca ranqueado); entra no filtro
            # casual sem ter ``mode`` próprio.
            statement = statement.where(or_(Lobby.mode == "casual", ClosedLobby.id.is_not(None)))
        else:
            statement = statement.where(Lobby.mode == scope.mode)
    return statement


def _match_sources(statement: Any) -> Any:
    """Junta as duas origens possíveis de uma partida, uma única vez cada."""

    return statement.outerjoin(Lobby, Lobby.id == Match.lobby_id).outerjoin(
        ClosedLobby, ClosedLobby.id == Match.closed_lobby_id
    )


def _matches_played(scope: _Scope) -> int:
    presence = (
        select(MatchParticipant.id)
        .where(
            MatchParticipant.match_id == Match.id,
            MatchParticipant.status == "checked_in",
        )
        .exists()
    )
    statement = _match_sources(select(func.count(Match.id)).select_from(Match)).where(
        Match.state == "FINALIZED",
        _in_window(Match.finalized_at, scope.start, scope.end),
        presence,
    )
    return int(scope.session.scalar(_apply_match_dimensions(statement, scope)) or 0)


def _unique_players(scope: _Scope) -> int:
    statement = _match_sources(
        select(func.count(func.distinct(MatchParticipant.user_id)))
        .select_from(Match)
        .join(MatchParticipant, MatchParticipant.match_id == Match.id)
    ).where(
        Match.state == "FINALIZED",
        _in_window(Match.finalized_at, scope.start, scope.end),
        MatchParticipant.status == "checked_in",
    )
    return int(scope.session.scalar(_apply_match_dimensions(statement, scope)) or 0)


def _no_show_rate(scope: _Scope) -> float | None:
    base = _match_sources(
        select(func.count(MatchParticipant.id))
        .select_from(MatchParticipant)
        .join(Match, Match.id == MatchParticipant.match_id)
    ).where(_in_window(Match.scheduled_start_at, scope.start, scope.end))
    expected = int(
        scope.session.scalar(
            _apply_match_dimensions(
                base.where(MatchParticipant.status.in_(PRESENCE_EXPECTED_STATUSES)), scope
            )
        )
        or 0
    )
    if expected == 0:
        return None
    missing = int(
        scope.session.scalar(
            _apply_match_dimensions(base.where(MatchParticipant.status == "no_show"), scope)
        )
        or 0
    )
    return round(missing / expected * 100, 2)


# ---------------------------------------------------------------------------
# Contas
# ---------------------------------------------------------------------------


def _new_accounts(scope: _Scope) -> int:
    statement = select(func.count(User.id)).where(
        _in_window(User.created_at, scope.start, scope.end)
    )
    if scope.city_lower is not None:
        in_city = (
            select(UserRegion.user_id)
            .where(
                UserRegion.user_id == User.id,
                UserRegion.city.is_not(None),
                func.lower(UserRegion.city) == scope.city_lower,
            )
            .exists()
        )
        statement = statement.where(in_city)
    return int(scope.session.scalar(statement) or 0)


# ---------------------------------------------------------------------------
# Reservas / dinheiro
# ---------------------------------------------------------------------------


def _booking_dimension_conditions(scope: _Scope) -> list[Any]:
    conditions: list[Any] = []
    if scope.sport_id is not None:
        format_ids = select(SportFormat.id).where(SportFormat.sport_id == scope.sport_id)
        matchmaking_lobbies = select(Lobby.id).where(Lobby.format_id.in_(format_ids))
        closed_lobbies = select(ClosedLobby.id).where(ClosedLobby.format_id.in_(format_ids))
        conditions.append(
            or_(
                Booking.lobby_id.in_(matchmaking_lobbies),
                Booking.closed_lobby_id.in_(closed_lobbies),
            )
        )
    if scope.city_lower is not None:
        matchmaking_lobbies = (
            select(Lobby.id)
            .join(Venue, Venue.id == Lobby.venue_id)
            .where(func.lower(Venue.city) == scope.city_lower)
        )
        closed_lobbies = (
            select(ClosedLobby.id)
            .join(OrganizationVenue, OrganizationVenue.id == ClosedLobby.venue_id)
            .where(func.lower(OrganizationVenue.city) == scope.city_lower)
        )
        conditions.append(
            or_(
                Booking.lobby_id.in_(matchmaking_lobbies),
                Booking.closed_lobby_id.in_(closed_lobbies),
            )
        )
    return conditions


def _confirmed_bookings(scope: _Scope) -> int:
    statement = select(func.count(Booking.id)).where(
        Booking.confirmed_at.is_not(None),
        _in_window(Booking.confirmed_at, scope.start, scope.end),
        Booking.status.not_in(NOT_CONFIRMED_STATUSES),
        *_booking_dimension_conditions(scope),
    )
    return int(scope.session.scalar(statement) or 0)


def _cancellation_rate(scope: _Scope) -> float | None:
    """Canceladas / criadas na mesma coorte (reservas criadas na janela).

    Usar a mesma coorte evita taxa acima de 100%: o numerador é o subconjunto
    das reservas criadas no período cujo status atual é de cancelamento.
    """

    dimensions = _booking_dimension_conditions(scope)
    cohort = _in_window(Booking.created_at, scope.start, scope.end)
    created = int(
        scope.session.scalar(select(func.count(Booking.id)).where(cohort, *dimensions)) or 0
    )
    if created == 0:
        return None
    cancelled = int(
        scope.session.scalar(
            select(func.count(Booking.id)).where(
                cohort,
                Booking.status.in_(CANCELLATION_STATUSES),
                *dimensions,
            )
        )
        or 0
    )
    return round(cancelled / created * 100, 2)


def _gmv_cents(scope: _Scope) -> int:
    statement = select(func.coalesce(func.sum(Booking.total_cents), 0)).where(
        Booking.confirmed_at.is_not(None),
        _in_window(Booking.confirmed_at, scope.start, scope.end),
        Booking.status.not_in(NOT_CONFIRMED_STATUSES),
        *_booking_dimension_conditions(scope),
    )
    return int(scope.session.scalar(statement) or 0)


def _joga_revenue_cents(scope: _Scope) -> int:
    """Taxa JOGA congelada na reserva; nunca o GMV."""

    statement = select(func.coalesce(func.sum(Booking.fee_cents), 0)).where(
        Booking.confirmed_at.is_not(None),
        _in_window(Booking.confirmed_at, scope.start, scope.end),
        Booking.status.not_in(NOT_CONFIRMED_STATUSES),
        *_booking_dimension_conditions(scope),
    )
    return int(scope.session.scalar(statement) or 0)


# ---------------------------------------------------------------------------
# Fila
# ---------------------------------------------------------------------------


def _apply_queue_dimensions(statement: Any, scope: _Scope) -> Any:
    if scope.sport_id is not None:
        statement = statement.join(SportFormat, SportFormat.id == QueueEntry.format_id).where(
            SportFormat.sport_id == scope.sport_id
        )
    if scope.mode is not None:
        statement = statement.where(QueueEntry.mode == scope.mode)
    return statement


def _queue_cohort_size(scope: _Scope) -> int:
    statement = select(func.count(QueueEntry.id)).where(
        _in_window(QueueEntry.created_at, scope.start, scope.end)
    )
    return int(scope.session.scalar(_apply_queue_dimensions(statement, scope)) or 0)


def _queue_match_rate(scope: _Scope) -> float | None:
    entries = _queue_cohort_size(scope)
    if entries == 0:
        return None
    matched_statement = select(func.count(QueueEntry.id)).where(
        _in_window(QueueEntry.created_at, scope.start, scope.end),
        QueueEntry.matched_at.is_not(None),
    )
    matched = int(scope.session.scalar(_apply_queue_dimensions(matched_statement, scope)) or 0)
    return round(matched / entries * 100, 2)


def _queue_wait_p90(scope: _Scope) -> float | None:
    """p90 calculado em Python por interpolação linear.

    A janela é a mesma dos outros cartões; o cálculo local mantém SQLite e
    PostgreSQL com o mesmo resultado. ``percentile_cont`` no banco fica como
    otimização futura quando houver índice em ``queue_entries.matched_at``.
    """

    statement = select(QueueEntry.matched_at, QueueEntry.created_at).where(
        QueueEntry.matched_at.is_not(None),
        _in_window(QueueEntry.matched_at, scope.start, scope.end),
    )
    rows = scope.session.execute(_apply_queue_dimensions(statement, scope)).all()
    durations = sorted(
        (ensure_utc(matched_at) - ensure_utc(created_at)).total_seconds()
        for matched_at, created_at in rows
        if matched_at is not None and created_at is not None
    )
    if not durations:
        return None
    return round(_linear_percentile(durations, 0.9), 2)


def _linear_percentile(values: list[float], fraction: float) -> float:
    """Interpolação linear equivalente a ``percentile_cont`` do PostgreSQL."""

    rank = fraction * (len(values) - 1)
    low = math.floor(rank)
    high = math.ceil(rank)
    if low == high:
        return values[low]
    return values[low] + (values[high] - values[low]) * (rank - low)


# ---------------------------------------------------------------------------
# Tickets / passes
# ---------------------------------------------------------------------------


def _tickets_passes(scope: _Scope) -> dict[str, int]:
    """Subcampos separados para não misturar venda, saldo e consumo."""

    sold_at = func.coalesce(TicketPurchase.paid_at, TicketPurchase.created_at)
    sold = int(
        scope.session.scalar(
            select(func.coalesce(func.sum(TicketPurchase.tickets), 0)).where(
                TicketPurchase.status == "paid",
                _in_window(sold_at, scope.start, scope.end),
            )
        )
        or 0
    )
    active = int(
        scope.session.scalar(
            select(func.coalesce(func.sum(TicketLot.remaining), 0)).where(
                TicketLot.remaining > 0,
                or_(TicketLot.expires_at.is_(None), TicketLot.expires_at > scope.now),
            )
        )
        or 0
    )
    consumed = -int(
        scope.session.scalar(
            select(func.coalesce(func.sum(TicketLedgerEntry.amount), 0)).where(
                TicketLedgerEntry.source == "consumption",
                TicketLedgerEntry.amount < 0,
                _in_window(TicketLedgerEntry.created_at, scope.start, scope.end),
            )
        )
        or 0
    )
    passes_active = int(
        scope.session.scalar(
            select(func.count(PassSubscription.id)).where(
                PassSubscription.status == "active",
                or_(
                    PassSubscription.starts_at.is_(None),
                    PassSubscription.starts_at <= scope.now,
                ),
                or_(
                    PassSubscription.ends_at.is_(None),
                    PassSubscription.ends_at > scope.now,
                ),
            )
        )
        or 0
    )
    return {
        "tickets_sold": sold,
        "tickets_active": active,
        "tickets_consumed": consumed,
        "passes_active": passes_active,
    }


# ---------------------------------------------------------------------------
# Cartões
# ---------------------------------------------------------------------------

MATCH_FILTERS = frozenset({"sport", "city", "mode"})
BOOKING_FILTERS = frozenset({"sport", "city"})
QUEUE_FILTERS = frozenset({"sport", "mode"})
ACCOUNT_FILTERS = frozenset({"city"})


def _unavailable(
    *,
    key: str,
    label: str,
    unit: str,
    definition: str,
    reason: str,
    source: CardSource = "postgres",
) -> Card:
    return Card(
        key=key,
        label=label,
        value=None,
        unit=unit,
        source=source,
        available=False,
        definition=definition,
        reason=reason,
    )


def _card(
    *,
    key: str,
    label: str,
    unit: str,
    definition: str,
    value: CardValue,
) -> Card:
    return Card(
        key=key,
        label=label,
        value=value,
        unit=unit,
        source="postgres",
        available=True,
        definition=definition,
    )


def _build_cards(scope: _Scope) -> list[Card]:
    cards: list[Card] = []

    if _has_unsupported_filter(scope, MATCH_FILTERS):
        cards.append(
            _unavailable(
                key="matches_played",
                label="Partidas realizadas",
                unit="count",
                definition="Partidas FINALIZED com presença confirmada no período",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="matches_played",
                label="Partidas realizadas",
                unit="count",
                definition="Partidas FINALIZED com presença confirmada no período",
                value=_matches_played(scope),
            )
        )

    if _has_unsupported_filter(scope, MATCH_FILTERS):
        cards.append(
            _unavailable(
                key="unique_players",
                label="Jogadores únicos que jogaram",
                unit="count",
                definition="Usuários distintos com presença em partida finalizada",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="unique_players",
                label="Jogadores únicos que jogaram",
                unit="count",
                definition="Usuários distintos com presença em partida finalizada",
                value=_unique_players(scope),
            )
        )

    if _has_unsupported_filter(scope, ACCOUNT_FILTERS):
        cards.append(
            _unavailable(
                key="new_accounts",
                label="Novas contas",
                unit="count",
                definition="Usuários criados no período",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="new_accounts",
                label="Novas contas",
                unit="count",
                definition="Usuários criados no período",
                value=_new_accounts(scope),
            )
        )

    # Definição de "perfil pronto" ainda não fecha de forma auditável com os
    # dados atuais. Melhor não exibir número do que inventar uma taxa.
    cards.append(
        _unavailable(
            key="activated_users",
            label="Usuários ativados",
            unit="count",
            definition="Perfil pronto + primeira fila ou reserva",
            reason="instrumentation_pending",
        )
    )

    if _has_unsupported_filter(scope, BOOKING_FILTERS):
        cards.append(
            _unavailable(
                key="confirmed_bookings",
                label="Reservas confirmadas",
                unit="count",
                definition="Reservas CONFIRMED no período",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="confirmed_bookings",
                label="Reservas confirmadas",
                unit="count",
                definition="Reservas CONFIRMED no período",
                value=_confirmed_bookings(scope),
            )
        )

    if _has_unsupported_filter(scope, BOOKING_FILTERS):
        cards.append(
            _unavailable(
                key="cancellation_rate",
                label="Taxa de cancelamento",
                unit="percent",
                definition="Canceladas / criadas no período",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="cancellation_rate",
                label="Taxa de cancelamento",
                unit="percent",
                definition="Canceladas / criadas no período",
                value=_cancellation_rate(scope),
            )
        )

    if _has_unsupported_filter(scope, QUEUE_FILTERS):
        cards.append(
            _unavailable(
                key="queue_match_rate",
                label="Taxa de match da fila",
                unit="percent",
                definition="Entradas que viraram lobby / entradas",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="queue_match_rate",
                label="Taxa de match da fila",
                unit="percent",
                definition="Entradas que viraram lobby / entradas",
                value=_queue_match_rate(scope),
            )
        )

    if _has_unsupported_filter(scope, QUEUE_FILTERS):
        cards.append(
            _unavailable(
                key="queue_wait_p90",
                label="Espera p90",
                unit="seconds",
                definition="p90 do tempo até match, em segundos",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="queue_wait_p90",
                label="Espera p90",
                unit="seconds",
                definition="p90 do tempo até match, em segundos",
                value=_queue_wait_p90(scope),
            )
        )

    if _has_unsupported_filter(scope, MATCH_FILTERS):
        cards.append(
            _unavailable(
                key="no_show_rate",
                label="No-show",
                unit="percent",
                definition="Faltas / partidas com presença esperada",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="no_show_rate",
                label="No-show",
                unit="percent",
                definition="Faltas / partidas com presença esperada",
                value=_no_show_rate(scope),
            )
        )

    if _has_unsupported_filter(scope, BOOKING_FILTERS):
        cards.append(
            _unavailable(
                key="gmv_cents",
                label="GMV",
                unit="cents",
                definition="Soma do valor das reservas confirmadas",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="gmv_cents",
                label="GMV",
                unit="cents",
                definition="Soma do valor das reservas confirmadas",
                value=_gmv_cents(scope),
            )
        )

    if _has_unsupported_filter(scope, BOOKING_FILTERS):
        cards.append(
            _unavailable(
                key="joga_revenue_cents",
                label="Comissão/receita realizada",
                unit="cents",
                definition="Soma da taxa JOGA (nunca GMV)",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="joga_revenue_cents",
                label="Comissão/receita realizada",
                unit="cents",
                definition="Soma da taxa JOGA (nunca GMV)",
                value=_joga_revenue_cents(scope),
            )
        )

    if _has_unsupported_filter(scope, frozenset()):
        cards.append(
            _unavailable(
                key="tickets_passes",
                label="Tickets/passe",
                unit="count",
                definition="Vendidos, ativos e consumidos; passes ativos em subcampos",
                reason="filter_not_supported",
            )
        )
    else:
        cards.append(
            _card(
                key="tickets_passes",
                label="Tickets/passe",
                unit="count",
                definition="Vendidos, ativos e consumidos; passes ativos em subcampos",
                value=_tickets_passes(scope),
            )
        )

    return cards


def build_overview(
    session: Session,
    *,
    from_at: datetime,
    to_at: datetime,
    sport: str | None = None,
    city: str | None = None,
    mode: str | None = None,
) -> Overview:
    """Monta os 12 cartões para a janela e os filtros informados."""

    start = ensure_utc(from_at)
    end = ensure_utc(to_at)
    if start >= end:
        raise InvalidPeriod

    sport_value = sport.strip() if sport and sport.strip() else None
    city_value = city.strip() if city and city.strip() else None
    mode_value = mode or None

    sport_id = _resolve_sport(session, sport_value) if sport_value is not None else None
    scope = _Scope(
        session=session,
        start=start,
        end=end,
        now=utcnow(),
        sport=sport_value,
        city=city_value,
        city_lower=city_value.lower() if city_value is not None else None,
        mode=mode_value,
        sport_id=sport_id,
    )
    return Overview(
        start=start,
        end=end,
        generated_at=utcnow(),
        sport=sport_value,
        city=city_value,
        mode=mode_value,
        cards=_build_cards(scope),
    )


__all__ = [
    "Card",
    "InvalidPeriod",
    "Overview",
    "UnknownSport",
    "build_overview",
]
