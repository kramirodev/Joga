"""Leitura administrativa do extrato financeiro, somente leitura."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.modules.finance.models import FinanceEvent
from app.modules.identity.clock import ensure_utc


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
) -> Sequence[FinanceEvent]:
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
    statement = (
        statement.order_by(FinanceEvent.occurred_at.desc(), FinanceEvent.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return session.scalars(statement).all()


__all__ = ["count_events", "list_events"]
