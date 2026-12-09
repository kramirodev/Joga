"""Agregado financeiro da plataforma para o painel admin (Q-13 fatia 4).

Somente leitura, sem PII e sem reconstruir nada em Python: cada grupo de
métricas é uma consulta de agregação no SQL. O recorte temporal é sempre
``[from, to)`` em UTC e cada cartão declara a fonte, a definição e se ela está
disponível.

Escopo: reservas (``bookings``), cobranças de reserva (``booking_payments``),
reembolsos (``payment_refunds``), repasses (``venue_releases``), contestações do
fornecedor (``financial_disputes``) e chargebacks de cartão (``chargebacks``).
Compras de ingresso/passe (``purchase_payments``) não entram no GMV porque não
têm o par valor-do-espaço/comissão congelado da reserva; ver
``docs/ESPECIFICACAO_DADOS_FINANCEIROS.md``.

Métricas de **fluxo** usam o período; métricas de **saldo** (repasse pendente e
contestação aberta) refletem o instante da consulta e não são recortadas.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy import func, inspect, select
from sqlalchemy.orm import Session

from app.modules.bookings.models import Booking, BookingPayment
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.payments.models import (
    Chargeback,
    FinancialDispute,
    PaymentRefund,
    VenueRelease,
)

SOURCE_TABLES = (
    "bookings",
    "booking_payments",
    "payment_refunds",
    "venue_releases",
    "financial_disputes",
    "chargebacks",
)

UNAVAILABLE_REASON = "fonte_indisponivel"

GMV_DEFINITION = (
    "Soma de bookings.total_cents (valor do espaço + comissão JOGA congelados "
    "na reserva) para reservas com confirmed_at em [from, to)."
)
VENUE_PRICE_DEFINITION = (
    "Soma de bookings.venue_price_cents no mesmo recorte do GMV: é o valor "
    "devido ao fornecedor e nunca entra na margem da plataforma."
)
JOGA_FEE_DEFINITION = (
    "Soma de bookings.fee_cents no mesmo recorte do GMV: margem contratada da "
    "plataforma. Não desconta tarifa do PSP; payment_fees cobre apenas "
    "purchase_payments, não cobranças de reserva."
)
BOOKINGS_COUNT_DEFINITION = "Contagem de reservas com confirmed_at em [from, to)."
PAYMENTS_COUNT_DEFINITION = (
    "Contagem de cobranças de reserva (booking_payments) com paid_at em "
    "[from, to); inclui cobranças depois reembolsadas, que aparecem em "
    "reembolsos."
)
REFUNDS_DEFINITION = (
    "Soma de payment_refunds.amount_cents com status PROCESSED e processed_at "
    "em [from, to). Reembolsos pendentes ou falhos não movimentam dinheiro."
)
REFUNDS_COUNT_DEFINITION = (
    "Contagem de payment_refunds com status PROCESSED e processed_at em [from, to)."
)
RELEASED_DEFINITION = (
    "Soma de venue_releases.amount_cents com status RELEASED e released_at em "
    "[from, to): repasses efetivamente liberados ao fornecedor no período."
)
PENDING_DEFINITION = (
    "Saldo de venue_releases com status PENDING no instante da consulta. É "
    "estoque, não fluxo: não é recortado por [from, to)."
)
DISPUTES_OPEN_DEFINITION = (
    "Soma de financial_disputes.amount_cents com status OPEN no instante da "
    "consulta. É estoque, não fluxo: não é recortado por [from, to)."
)
DISPUTES_OPEN_COUNT_DEFINITION = (
    "Contagem de financial_disputes com status OPEN no instante da consulta."
)
CHARGEBACKS_DEFINITION = (
    "Soma de chargebacks.amount_cents com opened_at em [from, to), qualquer "
    "status (OPEN/WON/LOST/CLOSED). É exposição aberta no período, não perda "
    "consolidada."
)
CHARGEBACKS_COUNT_DEFINITION = "Contagem de chargebacks com opened_at em [from, to)."


class InvalidPeriod(ValueError):
    """``from`` não é anterior a ``to``."""


@dataclass(frozen=True)
class Metric:
    """Cartão do painel: valor, unidade, fonte, definição e disponibilidade."""

    key: str
    label: str
    value: int | None
    unit: Literal["cents", "count"]
    source: str
    available: bool
    definition: str
    reason: str | None = None


@dataclass(frozen=True)
class Overview:
    """Agregado do período, pronto para serialização."""

    start: datetime
    end: datetime
    generated_at: datetime
    metrics: list[Metric]


def _table_availability(session: Session, tables: tuple[str, ...]) -> dict[str, bool]:
    """Diz se a tabela existe no banco atual, sem tentar consultá-la."""

    inspector = inspect(session.get_bind())
    return {table: inspector.has_table(table) for table in tables}


def _metric(
    *,
    key: str,
    label: str,
    value: int | None,
    unit: Literal["cents", "count"],
    source: str,
    definition: str,
    available: bool = True,
) -> Metric:
    return Metric(
        key=key,
        label=label,
        value=value if available else None,
        unit=unit,
        source=source,
        available=available,
        definition=definition,
        reason=None if available else UNAVAILABLE_REASON,
    )


def _booking_metrics(
    session: Session, start: datetime, end: datetime, available: bool
) -> list[Metric]:
    gmv = venue = fee = count = None
    if available:
        row = session.execute(
            select(
                func.coalesce(func.sum(Booking.total_cents), 0),
                func.coalesce(func.sum(Booking.venue_price_cents), 0),
                func.coalesce(func.sum(Booking.fee_cents), 0),
                func.count(),
            ).where(Booking.confirmed_at >= start, Booking.confirmed_at < end)
        ).one()
        gmv, venue, fee, count = (int(value or 0) for value in row)
    return [
        _metric(
            key="gmv_cents",
            label="GMV",
            value=gmv,
            unit="cents",
            source="bookings",
            definition=GMV_DEFINITION,
            available=available,
        ),
        _metric(
            key="venue_price_cents",
            label="Valor do espaço",
            value=venue,
            unit="cents",
            source="bookings",
            definition=VENUE_PRICE_DEFINITION,
            available=available,
        ),
        _metric(
            key="joga_fee_cents",
            label="Comissão da plataforma",
            value=fee,
            unit="cents",
            source="bookings",
            definition=JOGA_FEE_DEFINITION,
            available=available,
        ),
        _metric(
            key="bookings_count",
            label="Reservas confirmadas",
            value=count,
            unit="count",
            source="bookings",
            definition=BOOKINGS_COUNT_DEFINITION,
            available=available,
        ),
    ]


def _payments_count_metric(
    session: Session, start: datetime, end: datetime, available: bool
) -> Metric:
    count = None
    if available:
        count = int(
            session.scalar(
                select(func.count())
                .select_from(BookingPayment)
                .where(BookingPayment.paid_at >= start, BookingPayment.paid_at < end)
            )
            or 0
        )
    return _metric(
        key="payments_count",
        label="Pagamentos de reserva",
        value=count,
        unit="count",
        source="booking_payments",
        definition=PAYMENTS_COUNT_DEFINITION,
        available=available,
    )


def _refund_metrics(
    session: Session, start: datetime, end: datetime, available: bool
) -> list[Metric]:
    amount = count = None
    if available:
        row = session.execute(
            select(
                func.coalesce(func.sum(PaymentRefund.amount_cents), 0),
                func.count(),
            ).where(
                PaymentRefund.status == "PROCESSED",
                PaymentRefund.processed_at >= start,
                PaymentRefund.processed_at < end,
            )
        ).one()
        amount, count = (int(value or 0) for value in row)
    return [
        _metric(
            key="refunds_cents",
            label="Reembolsos",
            value=amount,
            unit="cents",
            source="payment_refunds",
            definition=REFUNDS_DEFINITION,
            available=available,
        ),
        _metric(
            key="refunds_count",
            label="Reembolsos processados",
            value=count,
            unit="count",
            source="payment_refunds",
            definition=REFUNDS_COUNT_DEFINITION,
            available=available,
        ),
    ]


def _release_metrics(
    session: Session, start: datetime, end: datetime, available: bool
) -> list[Metric]:
    released = pending = None
    if available:
        released = int(
            session.scalar(
                select(func.coalesce(func.sum(VenueRelease.amount_cents), 0)).where(
                    VenueRelease.status == "RELEASED",
                    VenueRelease.released_at >= start,
                    VenueRelease.released_at < end,
                )
            )
            or 0
        )
        pending = int(
            session.scalar(
                select(func.coalesce(func.sum(VenueRelease.amount_cents), 0)).where(
                    VenueRelease.status == "PENDING"
                )
            )
            or 0
        )
    return [
        _metric(
            key="releases_released_cents",
            label="Repasses liberados",
            value=released,
            unit="cents",
            source="venue_releases",
            definition=RELEASED_DEFINITION,
            available=available,
        ),
        _metric(
            key="releases_pending_cents",
            label="Repasses pendentes",
            value=pending,
            unit="cents",
            source="venue_releases",
            definition=PENDING_DEFINITION,
            available=available,
        ),
    ]


def _dispute_metrics(session: Session, available: bool) -> list[Metric]:
    amount = count = None
    if available:
        row = session.execute(
            select(
                func.coalesce(func.sum(FinancialDispute.amount_cents), 0),
                func.count(),
            ).where(FinancialDispute.status == "OPEN")
        ).one()
        amount, count = (int(value or 0) for value in row)
    return [
        _metric(
            key="disputes_open_cents",
            label="Contestações abertas",
            value=amount,
            unit="cents",
            source="financial_disputes",
            definition=DISPUTES_OPEN_DEFINITION,
            available=available,
        ),
        _metric(
            key="disputes_open_count",
            label="Contestações abertas (contagem)",
            value=count,
            unit="count",
            source="financial_disputes",
            definition=DISPUTES_OPEN_COUNT_DEFINITION,
            available=available,
        ),
    ]


def _chargeback_metrics(
    session: Session, start: datetime, end: datetime, available: bool
) -> list[Metric]:
    amount = count = None
    if available:
        row = session.execute(
            select(
                func.coalesce(func.sum(Chargeback.amount_cents), 0),
                func.count(),
            ).where(Chargeback.opened_at >= start, Chargeback.opened_at < end)
        ).one()
        amount, count = (int(value or 0) for value in row)
    return [
        _metric(
            key="chargebacks_cents",
            label="Chargebacks",
            value=amount,
            unit="cents",
            source="chargebacks",
            definition=CHARGEBACKS_DEFINITION,
            available=available,
        ),
        _metric(
            key="chargebacks_count",
            label="Chargebacks (contagem)",
            value=count,
            unit="count",
            source="chargebacks",
            definition=CHARGEBACKS_COUNT_DEFINITION,
            available=available,
        ),
    ]


def build_overview(
    session: Session,
    *,
    from_at: datetime,
    to_at: datetime,
    now: datetime | None = None,
) -> Overview:
    """Monta o agregado do período ``[from_at, to_at)`` em UTC.

    Levanta :class:`InvalidPeriod` quando ``from_at >= to_at``. Cada grupo de
    métricas roda em no máximo uma consulta; grupos cuja tabela não existe no
    banco retornam ``available=False`` com ``reason="fonte_indisponivel"`` em
    vez de inventar zero.
    """

    start = ensure_utc(from_at)
    end = ensure_utc(to_at)
    if start >= end:
        raise InvalidPeriod
    tables = _table_availability(session, SOURCE_TABLES)
    metrics: list[Metric] = []
    metrics.extend(_booking_metrics(session, start, end, tables["bookings"]))
    metrics.append(_payments_count_metric(session, start, end, tables["booking_payments"]))
    metrics.extend(_refund_metrics(session, start, end, tables["payment_refunds"]))
    metrics.extend(_release_metrics(session, start, end, tables["venue_releases"]))
    metrics.extend(_dispute_metrics(session, tables["financial_disputes"]))
    metrics.extend(_chargeback_metrics(session, start, end, tables["chargebacks"]))
    return Overview(
        start=start,
        end=end,
        generated_at=ensure_utc(now or utcnow()),
        metrics=metrics,
    )


__all__ = ["InvalidPeriod", "Metric", "Overview", "build_overview"]
