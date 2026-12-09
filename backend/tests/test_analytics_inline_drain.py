"""Drenagem inline de analytics: ciclo, lock, falha, no-op e intervalo."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.modules.analytics.drain_lock import analytics_drain_lock
from app.modules.analytics.events import AnalyticsRecorder
from app.modules.analytics.inline_drain import InlineAnalyticsDrain
from app.modules.analytics.models import AnalyticsEvent

NOW = datetime(2026, 12, 8, 10, 0, tzinfo=UTC)


class RecordingSender:
    def __init__(self) -> None:
        self.batches: list[list[dict[str, Any]]] = []
        self.closed = 0

    def send(self, batch: Any) -> None:
        self.batches.append(list(batch))

    def close(self) -> None:
        self.closed += 1


class FailingSender(RecordingSender):
    def send(self, batch: Any) -> None:
        super().send(batch)
        raise RuntimeError("posthog indisponível")


def _record(session: Session, *, count: int = 2) -> None:
    recorder = AnalyticsRecorder(session)
    for index in range(count):
        recorder.record(
            event_name="queue_joined",
            event_id=f"inline-{index}:joined",
            occurred_at=NOW + timedelta(seconds=index),
            properties={"entry_id": f"inline-{index}"},
        )
    session.commit()


def _drain(
    db_session: Session,
    *,
    sender: RecordingSender | None = None,
    sender_factory: Callable[[Any], Any] | None = None,
    lock: Callable[[Engine | Connection], AbstractContextManager[bool]] | None = None,
    interval: int = 30,
) -> InlineAnalyticsDrain:
    engine = db_session.get_bind()
    assert isinstance(engine, Engine)
    settings = get_settings().model_copy(update={"posthog_project_api_key": SecretStr("phc_test")})
    return InlineAnalyticsDrain(
        settings,
        session_factory=sessionmaker(bind=engine, expire_on_commit=False),
        engine=engine,
        sender_factory=(
            sender_factory
            if sender_factory is not None
            else lambda _settings: sender if sender is not None else RecordingSender()
        ),
        lock=lock if lock is not None else analytics_drain_lock,
        now=lambda: NOW + timedelta(hours=1),
        interval_seconds=interval,
    )


@contextmanager
def _held_by_other_process() -> Iterator[bool]:
    yield False


def test_cycle_sends_batch_and_marks_processed(db_session: Session) -> None:
    _record(db_session)
    sender = RecordingSender()
    drain = _drain(db_session, sender=sender)

    report = drain.run_cycle()

    assert report is not None
    assert (report.selected, report.sent, report.failed) == (2, 2, 0)
    assert len(sender.batches) == 1
    assert [item["event"] for item in sender.batches[0]] == ["queue_joined", "queue_joined"]
    assert sender.closed == 1

    rows = list(db_session.scalars(select(AnalyticsEvent).order_by(AnalyticsEvent.id)))
    assert len(rows) == 2
    for row in rows:
        db_session.refresh(row)
        assert row.processed_at is not None
        assert row.attempts == 0
        assert row.last_error is None


def test_provider_failure_keeps_event_pending_and_increments_attempts(
    db_session: Session,
) -> None:
    _record(db_session, count=1)
    sender = FailingSender()
    drain = _drain(db_session, sender=sender)

    report = drain.run_cycle()

    assert report is not None
    assert (report.selected, report.sent, report.failed) == (1, 0, 1)
    assert sender.closed == 1
    row = db_session.scalar(select(AnalyticsEvent))
    assert row is not None
    db_session.refresh(row)
    assert row.processed_at is None
    assert row.attempts == 1
    assert row.last_error is not None
    assert row.next_attempt_at is not None


def test_cycle_skips_when_another_drainer_holds_the_lock(db_session: Session) -> None:
    _record(db_session, count=1)
    sender = RecordingSender()
    drain = _drain(db_session, sender=sender, lock=lambda _bind: _held_by_other_process())

    assert drain.run_cycle() is None
    assert sender.batches == []
    # O sender é aberto antes do lock e fechado no finally, mesmo sem envio.
    assert sender.closed == 1

    row = db_session.scalar(select(AnalyticsEvent))
    assert row is not None
    db_session.refresh(row)
    assert row.processed_at is None
    assert row.attempts == 0


def test_missing_sender_disables_cycles_without_marking_events(db_session: Session) -> None:
    _record(db_session, count=1)
    calls = 0

    def _no_sender(_settings: Any) -> None:
        nonlocal calls
        calls += 1
        return None

    drain = _drain(db_session, sender_factory=_no_sender)

    assert drain.run_cycle() is None
    assert drain.run_cycle() is None
    # A fábrica é consultada uma única vez; depois o ciclo fica desativado.
    assert calls == 1

    row = db_session.scalar(select(AnalyticsEvent))
    assert row is not None
    db_session.refresh(row)
    assert row.processed_at is None
    assert row.attempts == 0


def test_constructor_rejects_invalid_interval(db_session: Session) -> None:
    for value in (9, 301):
        with pytest.raises(ValueError):
            _drain(db_session, interval=value)


def test_app_keeps_analytics_inline_drain_disabled_by_default(client) -> None:
    assert client.app.state.analytics_inline_drain is None
