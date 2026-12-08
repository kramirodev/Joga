"""Agregações das 6 famílias de insights do painel (somente leitura).

Regras desta fatia:

- **PostgreSQL é a fonte.** Toda métrica ``available`` vem de tabelas reais.
- **Nada é inventado.** Métrica sem definição de produto fechada ou sem
  instrumentação fica ``available:false`` com motivo estável.
- **Sem PII.** As respostas só têm contagens, somas, taxas, dias, ids e nomes
  comerciais de organização; nenhum dado individual de jogador sai do banco.
- **Sem N+1.** Cada família executa um número fixo de consultas agregadas.
- Janela ``[from, to)`` em UTC; ``to`` não entra na contagem.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import func, select, union_all
from sqlalchemy.orm import Session

from app.modules.bookings.models import Booking, BookingEvent, BookingParticipant
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import User
from app.modules.insights.service import (
    CANCELLATION_STATUSES,
    NOT_CONFIRMED_STATUSES,
)
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.moderation.models import ModerationReport
from app.modules.notifications.models import Notification
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.outbox.models import OutboxEvent
from app.modules.payments.models import FinancialDispute, PaymentRefund
from app.modules.results.models import MatchDispute
from app.modules.venues.models import VenueSpace

FamilyKey = Literal[
    "liquidity",
    "reservations_finance",
    "users_retention",
    "quality",
    "notifications",
    "venues_b2b",
]
MetricUnit = Literal["count", "percent", "seconds", "cents", "score"]
MetricValue = int | float | None
BreakdownDimension = Literal["day", "organization", "notification_kind"]

SOURCE: Literal["postgres"] = "postgres"

# Motivos estáveis. Não renomear: o painel usa o código para decidir o que
# exibir no lugar do número.
REASON_INSTRUMENTATION_PENDING = "instrumentation_pending"
REASON_DEFINITION_PENDING = "definition_pending"
REASON_SOURCE_NOT_AVAILABLE = "source_not_available"
REASON_FILTER_NOT_SUPPORTED = "filter_not_supported"

PRESENCE_EXPECTED_STATUSES = ("checked_in", "no_show")


class InvalidPeriod(ValueError):
    """``from`` não é anterior a ``to``."""


class InvalidOrganization(ValueError):
    """``organization_id`` não existe."""


class UnknownFamily(ValueError):
    """Família não catalogada."""


@dataclass(frozen=True)
class MetricSpec:
    """Definição estável de uma métrica, independente do período."""

    key: str
    label: str
    unit: MetricUnit
    definition: str
    implemented: bool = True
    reason: str | None = None


@dataclass(frozen=True)
class FamilySpec:
    """Contrato de uma família: rótulo, filtros e métricas."""

    key: FamilyKey
    label: str
    definition: str
    breakdown_dimension: BreakdownDimension
    supported_filters: frozenset[str]
    metrics: tuple[MetricSpec, ...]


@dataclass(frozen=True)
class Metric:
    """Métrica pronta para a resposta."""

    key: str
    label: str
    value: MetricValue
    unit: MetricUnit
    source: Literal["postgres"]
    available: bool
    definition: str
    reason: str | None = None


@dataclass(frozen=True)
class BreakdownRow:
    """Linha de detalhamento; ``bucket`` é dia ISO, id/nome de organização ou kind."""

    bucket: str
    label: str | None
    values: dict[str, MetricValue]


@dataclass(frozen=True)
class Breakdown:
    dimension: BreakdownDimension
    rows: list[BreakdownRow]
    total: int


@dataclass(frozen=True)
class FamilyResult:
    """Resposta completa de uma família."""

    family: FamilyKey
    label: str
    available: bool
    reason: str | None
    source: Literal["postgres"]
    definition: str
    start: datetime
    end: datetime
    generated_at: datetime
    organization_id: uuid.UUID | None
    metrics: list[Metric]
    breakdown: Breakdown


@dataclass(frozen=True)
class FamilySummary:
    """Item do índice de famílias."""

    family: FamilyKey
    label: str
    available: bool
    reason: str | None
    source: Literal["postgres"]
    definition: str
    metrics_total: int
    metrics_available: int


@dataclass(frozen=True)
class _FamilyData:
    values: dict[str, MetricValue]
    breakdown: Breakdown


def _in_window(column: Any, start: datetime, end: datetime) -> Any:
    return (column >= start) & (column < end)


def _scalar_int(session: Session, statement: Any) -> int:
    return int(session.scalar(statement) or 0)


def _rate(numerator: int, denominator: int) -> float | None:
    if denominator == 0:
        return None
    return round(numerator / denominator * 100, 2)


def _linear_percentile(values: list[float], fraction: float) -> float:
    rank = fraction * (len(values) - 1)
    low = math.floor(rank)
    high = math.ceil(rank)
    if low == high:
        return values[low]
    return values[low] + (values[high] - values[low]) * (rank - low)


def _date_bucket(session: Session, column: Any) -> Any:
    """Dia UTC do fato.

    PostgreSQL converte o ``timestamptz`` para UTC antes de truncar; sem isso o
    agrupamento seguiria o fuso da sessão. SQLite já guarda o valor sem offset.
    """

    if session.get_bind().dialect.name == "postgresql":
        return func.date(func.timezone("UTC", column))
    return func.date(column)


def _day(value: Any) -> str:
    """Normaliza o bucket de dia retornado por ``_date_bucket``."""

    if isinstance(value, datetime):
        return value.date().isoformat()
    if hasattr(value, "isoformat"):
        return str(value.isoformat())
    return str(value)


def _paginate(rows: list[BreakdownRow], limit: int, offset: int) -> list[BreakdownRow]:
    return rows[offset : offset + limit]


def _activity_subquery(start: datetime, end: datetime) -> Any:
    """Atividade de domínio por usuário: fila criada, reserva criada ou partida.

    A união é a definição de "ativo" usada na família de usuários. Nenhum
    ``user_id`` sai da resposta; a subquery só serve para contar distintos.
    """

    queue = select(
        QueueEntry.user_id.label("user_id"),
        QueueEntry.created_at.label("occurred_at"),
    ).where(_in_window(QueueEntry.created_at, start, end))
    bookings = (
        select(
            BookingParticipant.user_id.label("user_id"),
            Booking.created_at.label("occurred_at"),
        )
        .select_from(BookingParticipant)
        .join(Booking, Booking.id == BookingParticipant.booking_id)
        .where(
            BookingParticipant.active.is_(True),
            _in_window(Booking.created_at, start, end),
        )
    )
    matches = (
        select(
            MatchParticipant.user_id.label("user_id"),
            Match.scheduled_start_at.label("occurred_at"),
        )
        .select_from(MatchParticipant)
        .join(Match, Match.id == MatchParticipant.match_id)
        .where(_in_window(Match.scheduled_start_at, start, end))
    )
    return union_all(queue, bookings, matches).subquery("insights_activity")


# ---------------------------------------------------------------------------
# Catálogo
# ---------------------------------------------------------------------------

LIQUIDITY = FamilySpec(
    key="liquidity",
    label="Liquidez",
    definition="Fila, lobbies e partidas no período; ocupação aguarda denominador de agenda.",
    breakdown_dimension="day",
    supported_filters=frozenset(),
    metrics=(
        MetricSpec(
            key="queue_entries_created",
            label="Entradas na fila",
            unit="count",
            definition="Entradas criadas na janela, qualquer status atual",
        ),
        MetricSpec(
            key="queue_matched_rate",
            label="Taxa de match da fila",
            unit="percent",
            definition="Entradas criadas na janela com matched_at / entradas criadas",
        ),
        MetricSpec(
            key="queue_abandoned_rate",
            label="Abandono da fila",
            unit="percent",
            definition="Entradas criadas na janela com status cancelled/expired / entradas",
        ),
        MetricSpec(
            key="queue_wait_p90_seconds",
            label="Espera p90",
            unit="seconds",
            definition="p90 de matched_at - created_at para matches na janela",
        ),
        MetricSpec(
            key="lobbies_created",
            label="Lobbies criados",
            unit="count",
            definition="Lobbies de matchmaking criados na janela",
        ),
        MetricSpec(
            key="matches_played",
            label="Partidas realizadas",
            unit="count",
            definition="Partidas FINALIZED com presença confirmada, por finalized_at",
        ),
        MetricSpec(
            key="occupancy_rate",
            label="Ocupação das quadras",
            unit="percent",
            definition="Minutos reservados / minutos disponíveis na agenda",
            implemented=False,
            reason=REASON_DEFINITION_PENDING,
        ),
    ),
)

RESERVATIONS_FINANCE = FamilySpec(
    key="reservations_finance",
    label="Reservas e financeiro",
    definition="Reservas confirmadas, GMV, taxa JOGA, reembolsos e disputas no período.",
    breakdown_dimension="day",
    supported_filters=frozenset({"organization_id"}),
    metrics=(
        MetricSpec(
            key="confirmed_bookings",
            label="Reservas confirmadas",
            unit="count",
            definition="Reservas com confirmed_at na janela e status não cancelado",
        ),
        MetricSpec(
            key="cancellation_rate",
            label="Taxa de cancelamento",
            unit="percent",
            definition="Reservas criadas na janela com status de cancelamento / criadas",
        ),
        MetricSpec(
            key="gmv_cents",
            label="GMV",
            unit="cents",
            definition="Soma de total_cents das reservas confirmadas na janela",
        ),
        MetricSpec(
            key="joga_revenue_cents",
            label="Comissão/receita realizada",
            unit="cents",
            definition="Soma de fee_cents das reservas confirmadas (nunca o GMV)",
        ),
        MetricSpec(
            key="average_ticket_cents",
            label="Ticket médio",
            unit="cents",
            definition="GMV / reservas confirmadas na janela",
        ),
        MetricSpec(
            key="refunds_cents",
            label="Reembolsos",
            unit="cents",
            definition="Soma de reembolsos PENDING/PROCESSED criados na janela",
        ),
        MetricSpec(
            key="financial_disputes_opened",
            label="Disputas financeiras abertas",
            unit="count",
            definition="Disputas financeiras criadas na janela, qualquer desfecho posterior",
        ),
    ),
)

USERS_RETENTION = FamilySpec(
    key="users_retention",
    label="Usuários e retenção",
    definition="Contas novas, usuários ativos e retenção da coorte anterior.",
    breakdown_dimension="day",
    supported_filters=frozenset(),
    metrics=(
        MetricSpec(
            key="new_accounts",
            label="Novas contas",
            unit="count",
            definition="Usuários criados na janela",
        ),
        MetricSpec(
            key="active_users",
            label="Usuários ativos",
            unit="count",
            definition="Usuários distintos com fila criada, reserva criada ou partida na janela",
        ),
        MetricSpec(
            key="returning_users",
            label="Usuários recorrentes",
            unit="count",
            definition="Usuários ativos na janela criados antes de from",
        ),
        MetricSpec(
            key="retention_rate",
            label="Retenção da coorte anterior",
            unit="percent",
            definition=(
                "Usuários criados na janela anterior de mesmo tamanho com atividade "
                "na janela atual / tamanho da coorte"
            ),
        ),
    ),
)

QUALITY = FamilySpec(
    key="quality",
    label="Qualidade",
    definition=(
        "No-show, disputas, denúncias e cancelamentos de reserva; avaliações ainda sem fonte."
    ),
    breakdown_dimension="day",
    supported_filters=frozenset(),
    metrics=(
        MetricSpec(
            key="no_show_rate",
            label="No-show",
            unit="percent",
            definition="Participantes no_show / (checked_in + no_show) por scheduled_start_at",
        ),
        MetricSpec(
            key="disputed_matches",
            label="Partidas disputadas",
            unit="count",
            definition="Disputas de resultado abertas na janela",
        ),
        MetricSpec(
            key="moderation_reports",
            label="Denúncias",
            unit="count",
            definition="Denúncias de moderação criadas na janela",
        ),
        MetricSpec(
            key="booking_cancellations",
            label="Cancelamentos de reserva",
            unit="count",
            definition="Eventos booking.cancelled registrados na janela",
        ),
        MetricSpec(
            key="average_rating",
            label="Avaliação média",
            unit="score",
            definition="Nota média de avaliação entre jogadores ou de quadra",
            implemented=False,
            reason=REASON_SOURCE_NOT_AVAILABLE,
        ),
    ),
)

NOTIFICATIONS = FamilySpec(
    key="notifications",
    label="Notificações",
    definition=(
        "Notificações criadas, abertura na central e despacho de push; recibo do provedor falta."
    ),
    breakdown_dimension="notification_kind",
    supported_filters=frozenset(),
    metrics=(
        MetricSpec(
            key="notifications_created",
            label="Notificações criadas",
            unit="count",
            definition="Itens da central criados na janela",
        ),
        MetricSpec(
            key="notifications_read",
            label="Notificações abertas",
            unit="count",
            definition="Itens criados na janela com read_at preenchido",
        ),
        MetricSpec(
            key="read_rate",
            label="Taxa de abertura",
            unit="percent",
            definition="Itens criados na janela com read_at / itens criados",
        ),
        MetricSpec(
            key="push_dispatched",
            label="Push despachado",
            unit="count",
            definition="Eventos notification.created da outbox marcados DISPATCHED na janela",
        ),
        MetricSpec(
            key="push_failed",
            label="Push falhou",
            unit="count",
            definition="Eventos notification.created da outbox marcados FAILED na janela",
        ),
        MetricSpec(
            key="push_dispatch_rate",
            label="Taxa de despacho de push",
            unit="percent",
            definition="DISPATCHED / (DISPATCHED + FAILED) na janela de criação",
        ),
        MetricSpec(
            key="push_delivery_rate",
            label="Taxa de entrega do push",
            unit="percent",
            definition="Recibos de entrega do provedor (APNs/FCM)",
            implemented=False,
            reason=REASON_INSTRUMENTATION_PENDING,
        ),
    ),
)

VENUES_B2B = FamilySpec(
    key="venues_b2b",
    label="Quadras B2B",
    definition="Organizações, quadras, espaços e reservas por organização no período.",
    breakdown_dimension="organization",
    supported_filters=frozenset({"organization_id"}),
    metrics=(
        MetricSpec(
            key="organizations_created",
            label="Organizações criadas",
            unit="count",
            definition="Organizações B2B (não plataforma) criadas na janela",
        ),
        MetricSpec(
            key="venues_created",
            label="Estabelecimentos criados",
            unit="count",
            definition="organization_venues criados na janela, excluindo a organização plataforma",
        ),
        MetricSpec(
            key="spaces_created",
            label="Quadras/espaços criados",
            unit="count",
            definition="venue_spaces criados na janela em estabelecimentos B2B",
        ),
        MetricSpec(
            key="active_venues",
            label="Estabelecimentos ativos",
            unit="count",
            definition="organization_venues com status active no instante da geração",
        ),
        MetricSpec(
            key="active_spaces",
            label="Quadras/espaços ativos",
            unit="count",
            definition="venue_spaces com status active no instante da geração",
        ),
        MetricSpec(
            key="confirmed_bookings",
            label="Reservas confirmadas",
            unit="count",
            definition="Reservas confirmadas na janela das organizações B2B",
        ),
        MetricSpec(
            key="gmv_cents",
            label="GMV",
            unit="cents",
            definition="Soma de total_cents das reservas confirmadas na janela",
        ),
        MetricSpec(
            key="joga_revenue_cents",
            label="Comissão/receita realizada",
            unit="cents",
            definition="Soma de fee_cents das reservas confirmadas (nunca o GMV)",
        ),
        MetricSpec(
            key="occupancy_rate",
            label="Ocupação das quadras",
            unit="percent",
            definition="Minutos reservados / minutos disponíveis na agenda",
            implemented=False,
            reason=REASON_DEFINITION_PENDING,
        ),
    ),
)

FAMILY_SPECS: dict[FamilyKey, FamilySpec] = {
    "liquidity": LIQUIDITY,
    "reservations_finance": RESERVATIONS_FINANCE,
    "users_retention": USERS_RETENTION,
    "quality": QUALITY,
    "notifications": NOTIFICATIONS,
    "venues_b2b": VENUES_B2B,
}


def build_family_index() -> list[FamilySummary]:
    """Índice estático das famílias; disponibilidade é a da fonte, não do período."""

    summaries: list[FamilySummary] = []
    for spec in FAMILY_SPECS.values():
        available_count = sum(1 for metric in spec.metrics if metric.implemented)
        unavailable = next(
            (metric.reason for metric in spec.metrics if not metric.implemented), None
        )
        summaries.append(
            FamilySummary(
                family=spec.key,
                label=spec.label,
                available=available_count > 0,
                reason=None if available_count > 0 else unavailable,
                source=SOURCE,
                definition=spec.definition,
                metrics_total=len(spec.metrics),
                metrics_available=available_count,
            )
        )
    return summaries


def _resolve_organization(session: Session, value: uuid.UUID) -> uuid.UUID:
    resolved = session.scalar(select(Organization.id).where(Organization.id == value))
    if resolved is None:
        raise InvalidOrganization
    return uuid.UUID(str(resolved))


def _confirmed_booking_conditions(organization_id: uuid.UUID | None) -> list[Any]:
    conditions: list[Any] = [
        Booking.confirmed_at.is_not(None),
        Booking.status.not_in(NOT_CONFIRMED_STATUSES),
    ]
    if organization_id is not None:
        conditions.append(Booking.organization_id == organization_id)
    return conditions


# ---------------------------------------------------------------------------
# Liquidez
# ---------------------------------------------------------------------------


def _liquidity(session: Session, start: datetime, end: datetime) -> _FamilyData:
    cohort = _in_window(QueueEntry.created_at, start, end)
    entries = _scalar_int(session, select(func.count(QueueEntry.id)).where(cohort))
    matched = _scalar_int(
        session,
        select(func.count(QueueEntry.id)).where(cohort, QueueEntry.matched_at.is_not(None)),
    )
    abandoned = _scalar_int(
        session,
        select(func.count(QueueEntry.id)).where(
            cohort,
            QueueEntry.status.in_(("cancelled", "expired")),
        ),
    )

    wait_rows: list[Any] = list(
        session.execute(
            select(QueueEntry.matched_at, QueueEntry.created_at).where(
                QueueEntry.matched_at.is_not(None),
                _in_window(QueueEntry.matched_at, start, end),
            )
        ).all()
    )
    durations = sorted(
        (ensure_utc(row[0]) - ensure_utc(row[1])).total_seconds()
        for row in wait_rows
        if row[0] is not None and row[1] is not None
    )
    p90 = round(_linear_percentile(durations, 0.9), 2) if durations else None

    lobbies = _scalar_int(
        session,
        select(func.count(Lobby.id)).where(
            Lobby.origin == "matchmaking",
            _in_window(Lobby.created_at, start, end),
        ),
    )
    presence = (
        select(MatchParticipant.id)
        .where(
            MatchParticipant.match_id == Match.id,
            MatchParticipant.status == "checked_in",
        )
        .exists()
    )
    matches = _scalar_int(
        session,
        select(func.count(Match.id)).where(
            Match.state == "FINALIZED",
            _in_window(Match.finalized_at, start, end),
            presence,
        ),
    )

    queue_by_day: dict[str, dict[str, int]] = {}
    for day, total, matched_day in session.execute(
        select(
            _date_bucket(session, QueueEntry.created_at).label("day"),
            func.count(QueueEntry.id),
            func.count(QueueEntry.matched_at),
        )
        .where(cohort)
        .group_by("day")
    ).all():
        queue_by_day[_day(day)] = {
            "queue_entries_created": int(total),
            "queue_matched": int(matched_day),
        }

    lobby_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, Lobby.created_at).label("day"),
                func.count(Lobby.id),
            )
            .where(
                Lobby.origin == "matchmaking",
                _in_window(Lobby.created_at, start, end),
            )
            .group_by("day")
        ).all()
    }
    match_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, Match.finalized_at).label("day"),
                func.count(Match.id),
            )
            .where(
                Match.state == "FINALIZED",
                _in_window(Match.finalized_at, start, end),
                presence,
            )
            .group_by("day")
        ).all()
    }

    days = sorted(set(queue_by_day) | set(lobby_by_day) | set(match_by_day))
    rows = [
        BreakdownRow(
            bucket=day,
            label=None,
            values={
                "queue_entries_created": queue_by_day.get(day, {}).get("queue_entries_created", 0),
                "queue_matched": queue_by_day.get(day, {}).get("queue_matched", 0),
                "lobbies_created": lobby_by_day.get(day, 0),
                "matches_played": match_by_day.get(day, 0),
            },
        )
        for day in days
    ]
    return _FamilyData(
        values={
            "queue_entries_created": entries,
            "queue_matched_rate": _rate(matched, entries),
            "queue_abandoned_rate": _rate(abandoned, entries),
            "queue_wait_p90_seconds": p90,
            "lobbies_created": lobbies,
            "matches_played": matches,
        },
        breakdown=Breakdown(dimension="day", rows=rows, total=len(rows)),
    )


# ---------------------------------------------------------------------------
# Reservas e financeiro
# ---------------------------------------------------------------------------


def _reservations_finance(
    session: Session,
    start: datetime,
    end: datetime,
    organization_id: uuid.UUID | None,
) -> _FamilyData:
    confirmed_conditions = _confirmed_booking_conditions(organization_id)
    confirmed = _scalar_int(
        session,
        select(func.count(Booking.id)).where(
            *confirmed_conditions,
            _in_window(Booking.confirmed_at, start, end),
        ),
    )
    gmv = _scalar_int(
        session,
        select(func.coalesce(func.sum(Booking.total_cents), 0)).where(
            *confirmed_conditions,
            _in_window(Booking.confirmed_at, start, end),
        ),
    )
    revenue = _scalar_int(
        session,
        select(func.coalesce(func.sum(Booking.fee_cents), 0)).where(
            *confirmed_conditions,
            _in_window(Booking.confirmed_at, start, end),
        ),
    )

    cohort = _in_window(Booking.created_at, start, end)
    created = _scalar_int(
        session,
        select(func.count(Booking.id)).where(
            cohort,
            *_organization_condition(organization_id),
        ),
    )
    cancelled = _scalar_int(
        session,
        select(func.count(Booking.id)).where(
            cohort,
            Booking.status.in_(CANCELLATION_STATUSES),
            *_organization_condition(organization_id),
        ),
    )

    refunds_conditions: list[Any] = [
        PaymentRefund.status.in_(("PENDING", "PROCESSED")),
        _in_window(PaymentRefund.created_at, start, end),
    ]
    if organization_id is not None:
        refunds_conditions.append(Booking.organization_id == organization_id)
    refunds = _scalar_int(
        session,
        select(func.coalesce(func.sum(PaymentRefund.amount_cents), 0))
        .select_from(PaymentRefund)
        .join(Booking, Booking.id == PaymentRefund.booking_id)
        .where(*refunds_conditions),
    )

    dispute_conditions: list[Any] = [_in_window(FinancialDispute.created_at, start, end)]
    if organization_id is not None:
        dispute_conditions.append(FinancialDispute.organization_id == organization_id)
    disputes = _scalar_int(
        session,
        select(func.count(FinancialDispute.id)).where(*dispute_conditions),
    )

    booking_by_day: dict[str, dict[str, int]] = {}
    for day, total, total_gmv, total_revenue in session.execute(
        select(
            _date_bucket(session, Booking.confirmed_at).label("day"),
            func.count(Booking.id),
            func.coalesce(func.sum(Booking.total_cents), 0),
            func.coalesce(func.sum(Booking.fee_cents), 0),
        )
        .where(*confirmed_conditions, _in_window(Booking.confirmed_at, start, end))
        .group_by("day")
    ).all():
        booking_by_day[_day(day)] = {
            "confirmed_bookings": int(total),
            "gmv_cents": int(total_gmv),
            "joga_revenue_cents": int(total_revenue),
        }

    refund_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, PaymentRefund.created_at).label("day"),
                func.coalesce(func.sum(PaymentRefund.amount_cents), 0),
            )
            .select_from(PaymentRefund)
            .join(Booking, Booking.id == PaymentRefund.booking_id)
            .where(*refunds_conditions)
            .group_by("day")
        ).all()
    }

    days = sorted(set(booking_by_day) | set(refund_by_day))
    rows = [
        BreakdownRow(
            bucket=day,
            label=None,
            values={
                "confirmed_bookings": booking_by_day.get(day, {}).get("confirmed_bookings", 0),
                "gmv_cents": booking_by_day.get(day, {}).get("gmv_cents", 0),
                "joga_revenue_cents": booking_by_day.get(day, {}).get("joga_revenue_cents", 0),
                "refunds_cents": refund_by_day.get(day, 0),
            },
        )
        for day in days
    ]
    return _FamilyData(
        values={
            "confirmed_bookings": confirmed,
            "cancellation_rate": _rate(cancelled, created),
            "gmv_cents": gmv,
            "joga_revenue_cents": revenue,
            "average_ticket_cents": round(gmv / confirmed, 2) if confirmed else None,
            "refunds_cents": refunds,
            "financial_disputes_opened": disputes,
        },
        breakdown=Breakdown(dimension="day", rows=rows, total=len(rows)),
    )


def _organization_condition(organization_id: uuid.UUID | None) -> list[Any]:
    if organization_id is None:
        return []
    return [Booking.organization_id == organization_id]


# ---------------------------------------------------------------------------
# Usuários e retenção
# ---------------------------------------------------------------------------


def _users_retention(session: Session, start: datetime, end: datetime) -> _FamilyData:
    activity = _activity_subquery(start, end)
    new_accounts = _scalar_int(
        session,
        select(func.count(User.id)).where(_in_window(User.created_at, start, end)),
    )
    active_users = _scalar_int(
        session,
        select(func.count(func.distinct(activity.c.user_id))).select_from(activity),
    )
    returning_users = _scalar_int(
        session,
        select(func.count(func.distinct(activity.c.user_id)))
        .select_from(activity)
        .join(User, User.id == activity.c.user_id)
        .where(User.created_at < start),
    )

    window = end - start
    cohort_start = start - window
    cohort = (
        select(User.id.label("user_id"))
        .where(User.created_at >= cohort_start, User.created_at < start)
        .subquery("insights_retention_cohort")
    )
    cohort_size = _scalar_int(session, select(func.count()).select_from(cohort))
    retained = _scalar_int(
        session,
        select(func.count())
        .select_from(cohort)
        .where(cohort.c.user_id.in_(select(activity.c.user_id))),
    )

    new_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, User.created_at).label("day"),
                func.count(User.id),
            )
            .where(_in_window(User.created_at, start, end))
            .group_by("day")
        ).all()
    }
    activity_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, activity.c.occurred_at).label("day"),
                func.count(func.distinct(activity.c.user_id)),
            )
            .select_from(activity)
            .group_by("day")
        ).all()
    }
    days = sorted(set(new_by_day) | set(activity_by_day))
    rows = [
        BreakdownRow(
            bucket=day,
            label=None,
            values={
                "new_accounts": new_by_day.get(day, 0),
                "active_users": activity_by_day.get(day, 0),
            },
        )
        for day in days
    ]
    return _FamilyData(
        values={
            "new_accounts": new_accounts,
            "active_users": active_users,
            "returning_users": returning_users,
            "retention_rate": _rate(retained, cohort_size),
        },
        breakdown=Breakdown(dimension="day", rows=rows, total=len(rows)),
    )


# ---------------------------------------------------------------------------
# Qualidade
# ---------------------------------------------------------------------------


def _quality(session: Session, start: datetime, end: datetime) -> _FamilyData:
    expected_conditions = [
        _in_window(Match.scheduled_start_at, start, end),
        MatchParticipant.status.in_(PRESENCE_EXPECTED_STATUSES),
    ]
    expected = _scalar_int(
        session,
        select(func.count(MatchParticipant.id))
        .select_from(MatchParticipant)
        .join(Match, Match.id == MatchParticipant.match_id)
        .where(*expected_conditions),
    )
    missing = _scalar_int(
        session,
        select(func.count(MatchParticipant.id))
        .select_from(MatchParticipant)
        .join(Match, Match.id == MatchParticipant.match_id)
        .where(
            _in_window(Match.scheduled_start_at, start, end),
            MatchParticipant.status == "no_show",
        ),
    )
    disputes = _scalar_int(
        session,
        select(func.count(MatchDispute.id)).where(_in_window(MatchDispute.opened_at, start, end)),
    )
    reports = _scalar_int(
        session,
        select(func.count(ModerationReport.id)).where(
            _in_window(ModerationReport.created_at, start, end)
        ),
    )
    cancellations = _scalar_int(
        session,
        select(func.count(BookingEvent.id)).where(
            BookingEvent.event_type == "booking.cancelled",
            _in_window(BookingEvent.created_at, start, end),
        ),
    )

    matches_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, Match.scheduled_start_at).label("day"),
                func.count(Match.id),
            )
            .where(_in_window(Match.scheduled_start_at, start, end))
            .group_by("day")
        ).all()
    }
    no_show_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, Match.scheduled_start_at).label("day"),
                func.count(MatchParticipant.id),
            )
            .select_from(MatchParticipant)
            .join(Match, Match.id == MatchParticipant.match_id)
            .where(
                _in_window(Match.scheduled_start_at, start, end),
                MatchParticipant.status == "no_show",
            )
            .group_by("day")
        ).all()
    }
    dispute_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, MatchDispute.opened_at).label("day"),
                func.count(MatchDispute.id),
            )
            .where(_in_window(MatchDispute.opened_at, start, end))
            .group_by("day")
        ).all()
    }
    report_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, ModerationReport.created_at).label("day"),
                func.count(ModerationReport.id),
            )
            .where(_in_window(ModerationReport.created_at, start, end))
            .group_by("day")
        ).all()
    }
    cancellation_by_day = {
        _day(day): int(total)
        for day, total in session.execute(
            select(
                _date_bucket(session, BookingEvent.created_at).label("day"),
                func.count(BookingEvent.id),
            )
            .where(
                BookingEvent.event_type == "booking.cancelled",
                _in_window(BookingEvent.created_at, start, end),
            )
            .group_by("day")
        ).all()
    }

    days = sorted(
        set(matches_by_day)
        | set(no_show_by_day)
        | set(dispute_by_day)
        | set(report_by_day)
        | set(cancellation_by_day)
    )
    rows = [
        BreakdownRow(
            bucket=day,
            label=None,
            values={
                "matches": matches_by_day.get(day, 0),
                "no_shows": no_show_by_day.get(day, 0),
                "disputed_matches": dispute_by_day.get(day, 0),
                "moderation_reports": report_by_day.get(day, 0),
                "booking_cancellations": cancellation_by_day.get(day, 0),
            },
        )
        for day in days
    ]
    return _FamilyData(
        values={
            "no_show_rate": _rate(missing, expected),
            "disputed_matches": disputes,
            "moderation_reports": reports,
            "booking_cancellations": cancellations,
        },
        breakdown=Breakdown(dimension="day", rows=rows, total=len(rows)),
    )


# ---------------------------------------------------------------------------
# Notificações
# ---------------------------------------------------------------------------


def _notifications(session: Session, start: datetime, end: datetime) -> _FamilyData:
    created_conditions = [_in_window(Notification.created_at, start, end)]
    created = _scalar_int(session, select(func.count(Notification.id)).where(*created_conditions))
    read = _scalar_int(
        session,
        select(func.count(Notification.id)).where(
            *created_conditions,
            Notification.read_at.is_not(None),
        ),
    )

    outbox_conditions = [
        OutboxEvent.event_type == "notification.created",
        _in_window(OutboxEvent.created_at, start, end),
    ]
    dispatched = _scalar_int(
        session,
        select(func.count(OutboxEvent.id)).where(
            *outbox_conditions,
            OutboxEvent.status == "DISPATCHED",
        ),
    )
    failed = _scalar_int(
        session,
        select(func.count(OutboxEvent.id)).where(
            *outbox_conditions,
            OutboxEvent.status == "FAILED",
        ),
    )

    created_by_kind = {
        str(kind): int(total)
        for kind, total in session.execute(
            select(Notification.kind, func.count(Notification.id))
            .where(*created_conditions)
            .group_by(Notification.kind)
        ).all()
    }
    read_by_kind = {
        str(kind): int(total)
        for kind, total in session.execute(
            select(Notification.kind, func.count(Notification.id))
            .where(*created_conditions, Notification.read_at.is_not(None))
            .group_by(Notification.kind)
        ).all()
    }
    kinds = sorted(set(created_by_kind) | set(read_by_kind))
    rows = [
        BreakdownRow(
            bucket=kind,
            label=kind,
            values={
                "notifications_created": created_by_kind.get(kind, 0),
                "notifications_read": read_by_kind.get(kind, 0),
            },
        )
        for kind in kinds
    ]
    return _FamilyData(
        values={
            "notifications_created": created,
            "notifications_read": read,
            "read_rate": _rate(read, created),
            "push_dispatched": dispatched,
            "push_failed": failed,
            "push_dispatch_rate": _rate(dispatched, dispatched + failed),
        },
        breakdown=Breakdown(
            dimension="notification_kind",
            rows=rows,
            total=len(rows),
        ),
    )


# ---------------------------------------------------------------------------
# Quadras B2B
# ---------------------------------------------------------------------------


def _organization_where(organization_id: uuid.UUID | None) -> list[Any]:
    conditions: list[Any] = [Organization.is_platform.is_(False)]
    if organization_id is not None:
        conditions.append(Organization.id == organization_id)
    return conditions


def _venues_b2b(
    session: Session,
    start: datetime,
    end: datetime,
    organization_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> _FamilyData:
    org_conditions = _organization_where(organization_id)
    organizations_created = _scalar_int(
        session,
        select(func.count(Organization.id)).where(
            *org_conditions,
            _in_window(Organization.created_at, start, end),
        ),
    )
    venues_created = _scalar_int(
        session,
        select(func.count(OrganizationVenue.id))
        .select_from(OrganizationVenue)
        .join(Organization, Organization.id == OrganizationVenue.organization_id)
        .where(*org_conditions, _in_window(OrganizationVenue.created_at, start, end)),
    )
    spaces_created = _scalar_int(
        session,
        select(func.count(VenueSpace.id))
        .select_from(VenueSpace)
        .join(OrganizationVenue, OrganizationVenue.id == VenueSpace.organization_venue_id)
        .join(Organization, Organization.id == OrganizationVenue.organization_id)
        .where(*org_conditions, _in_window(VenueSpace.created_at, start, end)),
    )
    active_venues = _scalar_int(
        session,
        select(func.count(OrganizationVenue.id))
        .select_from(OrganizationVenue)
        .join(Organization, Organization.id == OrganizationVenue.organization_id)
        .where(*org_conditions, OrganizationVenue.status == "active"),
    )
    active_spaces = _scalar_int(
        session,
        select(func.count(VenueSpace.id))
        .select_from(VenueSpace)
        .join(OrganizationVenue, OrganizationVenue.id == VenueSpace.organization_venue_id)
        .join(Organization, Organization.id == OrganizationVenue.organization_id)
        .where(*org_conditions, VenueSpace.status == "active"),
    )
    confirmed_conditions = _confirmed_booking_conditions(organization_id)
    confirmed = _scalar_int(
        session,
        select(func.count(Booking.id)).where(
            *confirmed_conditions,
            _in_window(Booking.confirmed_at, start, end),
        ),
    )
    gmv = _scalar_int(
        session,
        select(func.coalesce(func.sum(Booking.total_cents), 0)).where(
            *confirmed_conditions,
            _in_window(Booking.confirmed_at, start, end),
        ),
    )
    revenue = _scalar_int(
        session,
        select(func.coalesce(func.sum(Booking.fee_cents), 0)).where(
            *confirmed_conditions,
            _in_window(Booking.confirmed_at, start, end),
        ),
    )

    venues_subquery = (
        select(
            OrganizationVenue.organization_id.label("organization_id"),
            func.count(OrganizationVenue.id).label("venues"),
        )
        .where(OrganizationVenue.status == "active")
        .group_by(OrganizationVenue.organization_id)
        .subquery("insights_org_venues")
    )
    spaces_subquery = (
        select(
            OrganizationVenue.organization_id.label("organization_id"),
            func.count(VenueSpace.id).label("spaces"),
        )
        .select_from(VenueSpace)
        .join(OrganizationVenue, OrganizationVenue.id == VenueSpace.organization_venue_id)
        .where(VenueSpace.status == "active")
        .group_by(OrganizationVenue.organization_id)
        .subquery("insights_org_spaces")
    )
    bookings_subquery = (
        select(
            Booking.organization_id.label("organization_id"),
            func.count(Booking.id).label("confirmed"),
            func.coalesce(func.sum(Booking.total_cents), 0).label("gmv"),
            func.coalesce(func.sum(Booking.fee_cents), 0).label("revenue"),
        )
        .where(*confirmed_conditions, _in_window(Booking.confirmed_at, start, end))
        .group_by(Booking.organization_id)
        .subquery("insights_org_bookings")
    )

    total = _scalar_int(session, select(func.count(Organization.id)).where(*org_conditions))
    rows_result: list[Any] = list(
        session.execute(
            select(
                Organization.id,
                Organization.name,
                func.coalesce(venues_subquery.c.venues, 0),
                func.coalesce(spaces_subquery.c.spaces, 0),
                func.coalesce(bookings_subquery.c.confirmed, 0),
                func.coalesce(bookings_subquery.c.gmv, 0),
                func.coalesce(bookings_subquery.c.revenue, 0),
            )
            .select_from(Organization)
            .outerjoin(
                venues_subquery,
                venues_subquery.c.organization_id == Organization.id,
            )
            .outerjoin(
                spaces_subquery,
                spaces_subquery.c.organization_id == Organization.id,
            )
            .outerjoin(
                bookings_subquery,
                bookings_subquery.c.organization_id == Organization.id,
            )
            .where(*org_conditions)
            .order_by(Organization.name, Organization.id)
            .limit(limit)
            .offset(offset)
        ).all()
    )
    rows = [
        BreakdownRow(
            bucket=str(row[0]),
            label=str(row[1]),
            values={
                "venues": int(row[2]),
                "spaces": int(row[3]),
                "confirmed_bookings": int(row[4]),
                "gmv_cents": int(row[5]),
                "joga_revenue_cents": int(row[6]),
            },
        )
        for row in rows_result
    ]
    return _FamilyData(
        values={
            "organizations_created": organizations_created,
            "venues_created": venues_created,
            "spaces_created": spaces_created,
            "active_venues": active_venues,
            "active_spaces": active_spaces,
            "confirmed_bookings": confirmed,
            "gmv_cents": gmv,
            "joga_revenue_cents": revenue,
        },
        breakdown=Breakdown(dimension="organization", rows=rows, total=total),
    )


# ---------------------------------------------------------------------------
# Montagem
# ---------------------------------------------------------------------------


def _blocked(spec: FamilySpec) -> _FamilyData:
    return _FamilyData(
        values={},
        breakdown=Breakdown(
            dimension=spec.breakdown_dimension,
            rows=[],
            total=0,
        ),
    )


def build_family(
    session: Session,
    *,
    family: FamilyKey,
    from_at: datetime,
    to_at: datetime,
    organization_id: uuid.UUID | None = None,
    limit: int = 50,
    offset: int = 0,
) -> FamilyResult:
    """Monta uma família. Filtro não suportado zera a resposta e explica o motivo."""

    spec = FAMILY_SPECS.get(family)
    if spec is None:
        raise UnknownFamily(family)

    start = ensure_utc(from_at)
    end = ensure_utc(to_at)
    if start >= end:
        raise InvalidPeriod

    resolved_organization = (
        _resolve_organization(session, organization_id) if organization_id is not None else None
    )
    blocked_reason: str | None = None
    if resolved_organization is not None and "organization_id" not in spec.supported_filters:
        blocked_reason = REASON_FILTER_NOT_SUPPORTED

    if blocked_reason is not None:
        data = _blocked(spec)
    elif family == "liquidity":
        data = _liquidity(session, start, end)
    elif family == "reservations_finance":
        data = _reservations_finance(session, start, end, resolved_organization)
    elif family == "users_retention":
        data = _users_retention(session, start, end)
    elif family == "quality":
        data = _quality(session, start, end)
    elif family == "notifications":
        data = _notifications(session, start, end)
    else:
        data = _venues_b2b(session, start, end, resolved_organization, limit, offset)

    rows = data.breakdown.rows
    if spec.breakdown_dimension in ("day", "notification_kind"):
        rows = _paginate(rows, limit, offset)

    metrics: list[Metric] = []
    for definition in spec.metrics:
        available = definition.implemented and blocked_reason is None
        reason = None if available else (blocked_reason or definition.reason)
        metrics.append(
            Metric(
                key=definition.key,
                label=definition.label,
                value=data.values.get(definition.key) if available else None,
                unit=definition.unit,
                source=SOURCE,
                available=available,
                definition=definition.definition,
                reason=reason,
            )
        )

    available_metrics = [metric for metric in metrics if metric.available]
    return FamilyResult(
        family=spec.key,
        label=spec.label,
        available=bool(available_metrics),
        reason=None if available_metrics else (blocked_reason or metrics[0].reason),
        source=SOURCE,
        definition=spec.definition,
        start=start,
        end=end,
        generated_at=utcnow(),
        organization_id=resolved_organization,
        metrics=metrics,
        breakdown=Breakdown(
            dimension=data.breakdown.dimension,
            rows=rows,
            total=data.breakdown.total,
        ),
    )


__all__ = [
    "Breakdown",
    "BreakdownRow",
    "FamilyKey",
    "FamilyResult",
    "FamilySpec",
    "FamilySummary",
    "InvalidOrganization",
    "InvalidPeriod",
    "Metric",
    "MetricSpec",
    "UnknownFamily",
    "build_family",
    "build_family_index",
]
