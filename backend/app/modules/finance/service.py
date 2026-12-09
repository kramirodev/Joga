"""Leitura administrativa do extrato financeiro, somente leitura."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.core.pagination import CursorNotFound, cursor_anchor, keyset_clause
from app.modules.finance.models import FinanceEvent
from app.modules.identity.clock import ensure_utc


@dataclass(frozen=True)
class EventPage:
    """Página de eventos; ``has_more`` sinaliza mais linhas na direção pedida."""

    events: list[FinanceEvent]
    has_more: bool


def _conditions(
    *,
    event_type: str | None,
    occurred_from: datetime | None,
    occurred_to: datetime | None,
    user_id: uuid.UUID | None,
    ref_type: str | None,
    ref_id: uuid.UUID | None,
) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = []
    if event_type is not None:
        conditions.append(FinanceEvent.event_type == event_type)
    if occurred_from is not None:
        conditions.append(FinanceEvent.occurred_at >= ensure_utc(occurred_from))
    if occurred_to is not None:
        conditions.append(FinanceEvent.occurred_at <= ensure_utc(occurred_to))
    if user_id is not None:
        conditions.append(FinanceEvent.user_id == user_id)
    if ref_type is not None:
        conditions.append(FinanceEvent.ref_type == ref_type)
    if ref_id is not None:
        conditions.append(FinanceEvent.ref_id == ref_id)
    return conditions


def count_events(
    session: Session,
    *,
    event_type: str | None = None,
    occurred_from: datetime | None = None,
    occurred_to: datetime | None = None,
    user_id: uuid.UUID | None = None,
    ref_type: str | None = None,
    ref_id: uuid.UUID | None = None,
) -> int:
    conditions = _conditions(
        event_type=event_type,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
    )
    statement = select(func.count()).select_from(FinanceEvent)
    if conditions:
        statement = statement.where(*conditions)
    return int(session.scalar(statement) or 0)


def list_events_page(
    session: Session,
    *,
    event_type: str | None = None,
    occurred_from: datetime | None = None,
    occurred_to: datetime | None = None,
    user_id: uuid.UUID | None = None,
    ref_type: str | None = None,
    ref_id: uuid.UUID | None = None,
    limit: int = 50,
    offset: int = 0,
    after_id: uuid.UUID | None = None,
    before_id: uuid.UUID | None = None,
) -> EventPage:
    """Página por ``offset`` ou cursor keyset, em ``occurred_at DESC, id DESC``.

    O cursor (``after_id``/``before_id``) tem precedência sobre ``offset`` e a
    âncora precisa satisfazer os mesmos filtros da consulta: um ``id`` fora do
    escopo levanta :class:`CursorNotFound` em vez de expor a linha.
    """

    conditions = _conditions(
        event_type=event_type,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
    )
    statement = select(FinanceEvent)
    if conditions:
        statement = statement.where(*conditions)
    cursor = cursor_anchor(after_id, before_id)
    newer = False
    if cursor is not None:
        anchor_id, newer = cursor
        anchor_statement = select(FinanceEvent.occurred_at).where(FinanceEvent.id == anchor_id)
        if conditions:
            anchor_statement = anchor_statement.where(*conditions)
        anchor_at = session.scalar(anchor_statement)
        if anchor_at is None:
            raise CursorNotFound("cursor fora do escopo dos eventos")
        statement = statement.where(
            keyset_clause(
                FinanceEvent.occurred_at,
                FinanceEvent.id,
                (anchor_at, anchor_id),
                newer=newer,
            )
        )
    else:
        statement = statement.offset(offset)
    # ``before_id`` busca as linhas mais novas mais próximas da âncora (ASC) e
    # devolve a página em ordem decrescente, como todas as outras.
    if newer:
        statement = statement.order_by(FinanceEvent.occurred_at.asc(), FinanceEvent.id.asc())
    else:
        statement = statement.order_by(FinanceEvent.occurred_at.desc(), FinanceEvent.id.desc())
    rows = list(session.scalars(statement.limit(limit + 1)).all())
    has_more = len(rows) > limit
    page = rows[:limit]
    if newer:
        page.reverse()
    return EventPage(events=page, has_more=has_more)


def list_events(
    session: Session,
    *,
    event_type: str | None = None,
    occurred_from: datetime | None = None,
    occurred_to: datetime | None = None,
    user_id: uuid.UUID | None = None,
    ref_type: str | None = None,
    ref_id: uuid.UUID | None = None,
    limit: int = 50,
    offset: int = 0,
    after_id: uuid.UUID | None = None,
    before_id: uuid.UUID | None = None,
) -> Sequence[FinanceEvent]:
    return list_events_page(
        session,
        event_type=event_type,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
        limit=limit,
        offset=offset,
        after_id=after_id,
        before_id=before_id,
    ).events


__all__ = ["EventPage", "count_events", "list_events", "list_events_page"]
