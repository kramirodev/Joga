"""Extrato financeiro do estabelecimento projetado do ledger de dupla entrada.

Substitui o antigo ``booking_ledger_entries`` (single-entry). Cada linha do
extrato é uma transação contábil que afeta a conta da quadra
(``venue_payable``/``venue_receivable``), com o valor da parte da quadra.

O identificador da linha é o ``ledger_transactions.id``. ``booking_payment_id``
fica nulo: o fato contábil é a reserva, não a cobrança individual do PSP.

A linha carrega também o preço congelado da reserva em duas linhas
(``venue_price_cents`` + ``fee_cents`` = ``total_cents``) e o ``release_id``
quando o fato é um repasse, para que o extrato seja reproduzível por reserva e
por repasse. O valor do fornecedor nunca é somado à receita do JOGA.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session, aliased
from sqlalchemy.sql.elements import ColumnElement
from sqlalchemy.sql.selectable import Subquery

from app.core.pagination import CursorNotFound, cursor_anchor, keyset_clause
from app.modules.bookings.models import Booking, BookingPayment
from app.modules.ledger.models import LedgerAccount, LedgerEntry, LedgerTransaction
from app.modules.payments.models import VenueRelease

# Tipo exibido no extrato -> (entry_type do contrato, direction).
STATEMENT_KINDS: dict[str, tuple[str, str]] = {
    "booking_confirmed": ("PAYMENT_CONFIRMED", "CREDIT"),
    "booking_refund": ("PAYMENT_REFUNDED", "DEBIT"),
    "payment_refund": ("PAYMENT_REFUNDED", "DEBIT"),
    "venue_release": ("VENUE_RELEASE", "CREDIT"),
}


@dataclass(frozen=True)
class StatementRow:
    """Linha do extrato; mantém os campos do contrato anterior."""

    id: uuid.UUID
    booking_id: uuid.UUID
    booking_payment_id: uuid.UUID | None
    entry_type: str
    direction: str
    amount_cents: int
    status: str
    details: dict[str, Any] | None
    created_at: datetime
    release_id: uuid.UUID | None = None
    venue_price_cents: int | None = None
    fee_cents: int | None = None
    total_cents: int | None = None


def _base_statement() -> Subquery:
    """Transações do ledger que compõem o extrato, com a reserva resolvida."""

    release_booking = aliased(Booking)
    booking_id = func.coalesce(
        Booking.id, BookingPayment.booking_id, VenueRelease.booking_id
    ).label("booking_id")
    venue_amount = (
        select(
            LedgerEntry.transaction_id.label("transaction_id"),
            func.coalesce(func.sum(LedgerEntry.amount_cents), 0).label("amount_cents"),
        )
        .join(LedgerAccount, LedgerAccount.id == LedgerEntry.account_id)
        .where(LedgerAccount.owner_kind == "venue")
        .group_by(LedgerEntry.transaction_id)
        .subquery()
    )
    # ``venue_release`` referencia a liberação, não a reserva; o join extra
    # permite devolver o preço congelado também nas linhas de repasse.
    statement = (
        select(
            LedgerTransaction.id.label("id"),
            booking_id,
            LedgerTransaction.kind.label("kind"),
            LedgerTransaction.idempotency_key.label("idempotency_key"),
            LedgerTransaction.occurred_at.label("occurred_at"),
            venue_amount.c.amount_cents.label("amount_cents"),
            VenueRelease.id.label("release_id"),
            func.coalesce(Booking.venue_price_cents, release_booking.venue_price_cents).label(
                "venue_price_cents"
            ),
            func.coalesce(Booking.fee_cents, release_booking.fee_cents).label("fee_cents"),
            func.coalesce(Booking.total_cents, release_booking.total_cents).label("total_cents"),
        )
        .outerjoin(
            Booking,
            and_(
                LedgerTransaction.ref_type == "booking",
                Booking.id == LedgerTransaction.ref_id,
            ),
        )
        .outerjoin(
            BookingPayment,
            and_(
                LedgerTransaction.ref_type == "booking_payment",
                BookingPayment.id == LedgerTransaction.ref_id,
            ),
        )
        .outerjoin(
            VenueRelease,
            and_(
                LedgerTransaction.ref_type == "venue_release",
                VenueRelease.id == LedgerTransaction.ref_id,
            ),
        )
        .outerjoin(release_booking, release_booking.id == VenueRelease.booking_id)
        .outerjoin(venue_amount, venue_amount.c.transaction_id == LedgerTransaction.id)
        .where(LedgerTransaction.kind.in_(tuple(STATEMENT_KINDS)))
    )
    return statement.subquery()


def _row(raw: Any) -> StatementRow:
    entry_type, direction = STATEMENT_KINDS[str(raw.kind)]
    return StatementRow(
        id=raw.id,
        booking_id=raw.booking_id,
        booking_payment_id=None,
        entry_type=entry_type,
        direction=direction,
        amount_cents=int(raw.amount_cents),
        status="POSTED",
        details={"kind": str(raw.kind), "idempotency_key": str(raw.idempotency_key)},
        created_at=raw.occurred_at,
        release_id=raw.release_id,
        venue_price_cents=None if raw.venue_price_cents is None else int(raw.venue_price_cents),
        fee_cents=None if raw.fee_cents is None else int(raw.fee_cents),
        total_cents=None if raw.total_cents is None else int(raw.total_cents),
    )


@dataclass(frozen=True)
class StatementPage:
    """Página do extrato; ``has_more`` sinaliza mais linhas na direção pedida."""

    rows: list[StatementRow]
    has_more: bool


def _conditions(
    sub: Subquery,
    *,
    organization_id: uuid.UUID | None,
    booking_id: uuid.UUID | None,
    occurred_from: datetime | None,
    occurred_to: datetime | None,
) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = [sub.c.amount_cents > 0]
    if organization_id is not None:
        conditions.append(
            sub.c.booking_id.in_(
                select(Booking.id).where(Booking.organization_id == organization_id)
            )
        )
    if booking_id is not None:
        conditions.append(sub.c.booking_id == booking_id)
    if occurred_from is not None:
        conditions.append(sub.c.occurred_at >= occurred_from)
    if occurred_to is not None:
        conditions.append(sub.c.occurred_at < occurred_to)
    return conditions


def statement_page(
    session: Session,
    *,
    organization_id: uuid.UUID | None = None,
    booking_id: uuid.UUID | None = None,
    occurred_from: datetime | None = None,
    occurred_to: datetime | None = None,
    limit: int = 50,
    offset: int = 0,
    after_id: uuid.UUID | None = None,
    before_id: uuid.UUID | None = None,
) -> StatementPage:
    """Página do extrato por ``offset`` ou por cursor keyset.

    Ordem estável: ``occurred_at DESC, id DESC``. O cursor (``after_id`` para
    avançar, ``before_id`` para voltar) tem precedência sobre ``offset`` e é
    resolvido dentro do mesmo escopo de organização/período: um ``id`` de outra
    organização ou fora do filtro levanta :class:`CursorNotFound` em vez de
    vazar a existência da linha.
    """

    sub = _base_statement()
    conditions = _conditions(
        sub,
        organization_id=organization_id,
        booking_id=booking_id,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
    )
    query = select(sub).where(*conditions)
    cursor = cursor_anchor(after_id, before_id)
    newer = False
    if cursor is not None:
        anchor_id, newer = cursor
        anchor_row = session.execute(
            select(sub.c.occurred_at, sub.c.id).where(*conditions, sub.c.id == anchor_id)
        ).first()
        if anchor_row is None:
            raise CursorNotFound("cursor fora do escopo do extrato")
        query = query.where(
            keyset_clause(
                sub.c.occurred_at,
                sub.c.id,
                (anchor_row.occurred_at, anchor_row.id),
                newer=newer,
            )
        )
    else:
        query = query.offset(offset)
    # ``before_id`` busca as linhas mais novas mais próximas da âncora (ASC) e
    # devolve a página em ordem decrescente, como todas as outras.
    if newer:
        query = query.order_by(sub.c.occurred_at.asc(), sub.c.id.asc())
    else:
        query = query.order_by(sub.c.occurred_at.desc(), sub.c.id.desc())
    raw_rows = session.execute(query.limit(limit + 1)).all()
    has_more = len(raw_rows) > limit
    page_rows = raw_rows[:limit]
    if newer:
        page_rows = list(reversed(page_rows))
    return StatementPage(rows=[_row(raw) for raw in page_rows], has_more=has_more)


def statement(
    session: Session,
    *,
    organization_id: uuid.UUID | None = None,
    booking_id: uuid.UUID | None = None,
    occurred_from: datetime | None = None,
    occurred_to: datetime | None = None,
    limit: int = 50,
    offset: int = 0,
    after_id: uuid.UUID | None = None,
    before_id: uuid.UUID | None = None,
) -> list[StatementRow]:
    """Extrato paginado por organização ou por reserva, em ordem decrescente.

    ``occurred_from`` é inclusivo e ``occurred_to`` é exclusivo. O filtro usa o
    instante do fato contábil (``ledger_transactions.occurred_at``), que é
    imutável por ser o ledger append-only.
    """

    return statement_page(
        session,
        organization_id=organization_id,
        booking_id=booking_id,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        limit=limit,
        offset=offset,
        after_id=after_id,
        before_id=before_id,
    ).rows


def count_statement(
    session: Session,
    *,
    organization_id: uuid.UUID | None = None,
    booking_id: uuid.UUID | None = None,
    occurred_from: datetime | None = None,
    occurred_to: datetime | None = None,
) -> int:
    sub = _base_statement()
    conditions = _conditions(
        sub,
        organization_id=organization_id,
        booking_id=booking_id,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
    )
    return int(session.scalar(select(func.count()).select_from(sub).where(*conditions)) or 0)


__all__ = [
    "STATEMENT_KINDS",
    "StatementPage",
    "StatementRow",
    "count_statement",
    "statement",
    "statement_page",
]
