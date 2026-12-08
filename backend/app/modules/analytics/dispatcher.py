"""Drenagem da Outbox de analytics: lock, envio em lote, retry e marcação.

O worker abre uma sessão curta por ciclo, trava o lote com ``FOR UPDATE SKIP
LOCKED`` (PostgreSQL), envia os eventos para o PostHog e só então marca
``processed_at``. Um erro mantém a linha pendente, incrementa ``attempts`` e
agenda a próxima tentativa com backoff exponencial.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.modules.analytics.models import AnalyticsEvent
from app.modules.analytics.posthog import AnalyticsBatchSender
from app.modules.identity.clock import ensure_utc, utcnow

MAX_RETRY_SECONDS = 6 * 60 * 60
SYSTEM_DISTINCT_ID = "system"


@dataclass(frozen=True)
class DrainReport:
    selected: int
    sent: int
    failed: int


def posthog_event(row: AnalyticsEvent) -> dict[str, Any]:
    """Converte a linha da Outbox no item aceito pelo ``/batch/``.

    ``$insert_id`` repete o ``event_id``: se a sessão cair depois do envio e
    antes do commit, o PostHog descarta a repetição em vez de duplicar o funil.
    """

    occurred_at = ensure_utc(row.occurred_at)
    properties: dict[str, Any] = dict(row.properties)
    properties["$insert_id"] = row.event_id
    properties["event_id"] = row.event_id
    distinct_id = str(row.user_id) if row.user_id is not None else SYSTEM_DISTINCT_ID
    return {
        "event": row.event_name,
        "distinct_id": distinct_id,
        "timestamp": occurred_at.isoformat(),
        "properties": properties,
    }


def pending_events(
    session: Session,
    *,
    limit: int,
    now: datetime,
    max_attempts: int,
) -> list[AnalyticsEvent]:
    statement = (
        select(AnalyticsEvent)
        .where(
            AnalyticsEvent.processed_at.is_(None),
            AnalyticsEvent.attempts < max_attempts,
            or_(
                AnalyticsEvent.next_attempt_at.is_(None),
                AnalyticsEvent.next_attempt_at <= now,
            ),
        )
        .order_by(AnalyticsEvent.occurred_at, AnalyticsEvent.id)
        .limit(limit)
    )
    if session.get_bind().dialect.name == "postgresql":
        statement = statement.with_for_update(skip_locked=True)
    return list(session.scalars(statement))


def drain_analytics_outbox(
    session: Session,
    sender: AnalyticsBatchSender,
    *,
    batch_size: int = 100,
    max_attempts: int = 10,
    retry_base_seconds: int = 30,
    now: datetime | None = None,
) -> DrainReport:
    moment = ensure_utc(now or utcnow())
    rows = pending_events(
        session,
        limit=batch_size,
        now=moment,
        max_attempts=max_attempts,
    )
    if not rows:
        return DrainReport(selected=0, sent=0, failed=0)

    batch = [posthog_event(row) for row in rows]
    try:
        sender.send(batch)
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"[:500]
        for row in rows:
            row.attempts += 1
            row.last_error = error
            row.next_attempt_at = moment + retry_delay(
                row.attempts, base_seconds=retry_base_seconds
            )
            row.processed_at = None
        session.flush()
        return DrainReport(selected=len(rows), sent=0, failed=len(rows))

    for row in rows:
        row.processed_at = moment
        row.last_error = None
        row.next_attempt_at = None
    session.flush()
    return DrainReport(selected=len(rows), sent=len(rows), failed=0)


def retry_delay(attempts: int, *, base_seconds: int) -> timedelta:
    """Backoff exponencial limitado a :data:`MAX_RETRY_SECONDS`."""

    exponent = max(0, attempts - 1)
    seconds = min(base_seconds * (2**exponent), MAX_RETRY_SECONDS)
    return timedelta(seconds=seconds)
