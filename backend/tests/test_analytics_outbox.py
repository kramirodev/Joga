"""Outbox de analytics: ordem, idempotência, PII e worker (PostHog)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any

import pytest
from pydantic import SecretStr
from sqlalchemy import create_engine, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.infrastructure.database.base import Base
from app.modules.analytics.dispatcher import drain_analytics_outbox, posthog_event
from app.modules.analytics.events import (
    AnalyticsPropertyError,
    AnalyticsRecorder,
    assert_no_pii,
)
from app.modules.analytics.models import AnalyticsEvent
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyParticipant
from app.modules.identity.clock import ensure_utc
from app.modules.identity.models import User
from app.modules.matches.models import Match
from app.modules.matches.service import MatchService
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.matchmaking.service import MatchmakingService
from app.modules.profile.models import (
    Availability,
    Sport,
    SportFormat,
    UserRegion,
    UserSportProfile,
)
from workers.analytics_outbox import AnalyticsOutboxWorker

NOW = datetime(2026, 12, 8, 10, 0, tzinfo=UTC)


def _suffix() -> str:
    return uuid.uuid4().hex[:8]


def make_user(session: Session) -> uuid.UUID:
    user = User(status="active")
    session.add(user)
    session.flush()
    return user.id


def make_format(session: Session, *, team_size: int = 2) -> SportFormat:
    suffix = _suffix()
    sport = Sport(slug=f"sport-{suffix}", name=f"Sport {suffix}")
    session.add(sport)
    session.flush()
    sport_format = SportFormat(
        sport_id=sport.id,
        slug=f"format-{suffix}",
        name=f"Format {suffix}",
        team_size=team_size,
        total_participants=team_size * 2,
        play_minutes=50,
        break_minutes=10,
        duration_minutes=60,
        version=1,
    )
    session.add(sport_format)
    session.flush()
    return sport_format


def add_availability(session: Session, user_id: uuid.UUID) -> None:
    for weekday in range(1, 8):
        session.add(
            Availability(
                user_id=user_id,
                weekday=weekday,
                start_time=time(6, 0),
                end_time=time(23, 0),
                timezone="America/Sao_Paulo",
            )
        )


def add_player(
    session: Session,
    sport_format: SportFormat,
    *,
    level: str = "intermediate",
    court: str = "ANY",
    availability: bool = True,
) -> uuid.UUID:
    user_id = make_user(session)
    session.add(
        UserSportProfile(
            user_id=user_id,
            format_id=sport_format.id,
            level=level,
            court_preference=court,
        )
    )
    session.add(
        UserRegion(
            user_id=user_id,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=10,
            center_lat=-23.55,
            center_lng=-46.63,
        )
    )
    if availability:
        add_availability(session, user_id)
    session.flush()
    return user_id


def all_events(session: Session) -> list[AnalyticsEvent]:
    return list(
        session.scalars(
            select(AnalyticsEvent).order_by(AnalyticsEvent.occurred_at, AnalyticsEvent.id)
        )
    )


def events_since(session: Session, moment: datetime) -> list[AnalyticsEvent]:
    return [row for row in all_events(session) if ensure_utc(row.occurred_at) >= moment]


def event_names(rows: list[AnalyticsEvent]) -> list[str]:
    return [row.event_name for row in rows]


# --- PUT: canceladas -> preservadas -> novas -------------------------------


def test_put_emits_cancelled_then_updated_then_joined(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    format_a = make_format(db_session)
    format_b = make_format(db_session)
    format_c = make_format(db_session)
    user_id = add_player(db_session, format_a)
    for format_id in (format_b.id, format_c.id):
        db_session.add(
            UserSportProfile(
                user_id=user_id,
                format_id=format_id,
                level="intermediate",
                court_preference="ANY",
            )
        )
    db_session.flush()

    first = service.replace_targets(
        user_id, [(format_a.id, "casual"), (format_b.id, "casual")], now=NOW
    )
    first_ids = {entry.format_id: entry.id for entry in first}
    db_session.flush()

    # Nível e quadra mudam no par preservado; B sai; C entra.
    profile_a = db_session.scalar(
        select(UserSportProfile).where(
            UserSportProfile.user_id == user_id,
            UserSportProfile.format_id == format_a.id,
        )
    )
    assert profile_a is not None
    profile_a.level = "advanced"
    second_moment = NOW + timedelta(minutes=1)
    service.replace_targets(
        user_id,
        [(format_a.id, "casual"), (format_c.id, "casual")],
        court_preferences={(format_a.id, "casual"): "PUBLIC_ONLY"},
        now=second_moment,
    )
    db_session.flush()

    second_events = events_since(db_session, second_moment)
    assert event_names(second_events) == [
        "queue_cancelled",
        "queue_updated",
        "queue_joined",
    ]

    cancelled, updated, joined = second_events
    assert cancelled.properties["reason"] == "replaced"
    assert cancelled.properties["entry_id"] == str(first_ids[format_b.id])
    assert updated.properties["entry_id"] == str(first_ids[format_a.id])
    assert updated.properties["changed"] == ["court_preference", "level"]
    assert joined.properties["format_id"] == str(format_c.id)

    # Linha preservada: mesmo id/created_at, sem novo ``queue_joined``.
    preserved = db_session.get(QueueEntry, first_ids[format_a.id])
    assert preserved is not None
    assert ensure_utc(preserved.created_at) == NOW
    assert preserved.level == "advanced"
    assert preserved.court_preference == "PUBLIC_ONLY"
    joined_ids = [
        row.event_id for row in all_events(db_session) if row.event_name == "queue_joined"
    ]
    assert joined_ids.count(f"{preserved.id}:joined") == 1

    removed = db_session.get(QueueEntry, first_ids[format_b.id])
    assert removed is not None
    assert removed.status == "cancelled"
    assert removed.close_reason == "replaced"
    assert removed.closed_at is not None


def test_leave_sets_user_leave_and_emits_once(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    user_id = add_player(db_session, sport_format)
    service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()

    assert service.leave(user_id) is True

    entries = list(db_session.scalars(select(QueueEntry)))
    assert len(entries) == 1
    assert entries[0].status == "cancelled"
    assert entries[0].close_reason == "user_leave"
    assert entries[0].closed_at is not None

    cancelled = [row for row in all_events(db_session) if row.event_name == "queue_cancelled"]
    assert len(cancelled) == 1
    assert cancelled[0].properties == {
        "entry_id": str(entries[0].id),
        "reason": "user_leave",
    }


# --- Worker: expira antes; matched; lobby; match ---------------------------


def test_expired_entry_never_becomes_matched_in_same_cycle(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    old_user = add_player(db_session, sport_format)
    old_entry = service.enqueue(old_user, sport_format.id, now=NOW - timedelta(hours=30))
    old_entry.expires_at = NOW - timedelta(hours=6)
    for _ in range(3):
        user_id = add_player(db_session, sport_format)
        service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()

    result = service.run_once(NOW)
    db_session.flush()

    assert result.entries_expired == 1
    assert result.lobbies_formed == 0
    db_session.refresh(old_entry)
    assert old_entry.status == "expired"
    assert old_entry.close_reason == "expired"
    assert old_entry.closed_at is not None
    assert "queue_matched" not in event_names(all_events(db_session))
    expired = [row for row in all_events(db_session) if row.event_name == "queue_expired"]
    assert len(expired) == 1
    assert expired[0].event_id == f"{old_entry.id}:expired"
    assert expired[0].properties["waited_seconds"] >= 24 * 3600


def test_worker_cycle_orders_matched_lobby_match(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    for _ in range(4):
        user_id = add_player(db_session, sport_format)
        service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()

    run_moment = NOW + timedelta(minutes=5)
    result = service.run_once(run_moment)
    db_session.flush()

    assert result.lobbies_formed == 1
    names = event_names(events_since(db_session, run_moment))
    assert names == [
        "queue_matched",
        "queue_matched",
        "queue_matched",
        "queue_matched",
        "lobby_created",
        "match_created",
    ]
    lobby = db_session.scalar(select(Lobby))
    match = db_session.scalar(select(Match))
    assert lobby is not None and match is not None
    matched = [
        row for row in events_since(db_session, run_moment) if row.event_name == "queue_matched"
    ]
    assert {row.properties["lobby_id"] for row in matched} == {str(lobby.id)}
    assert {row.properties["match_id"] for row in matched} == {str(match.id)}
    assert {row.properties["via"] for row in matched} == {"new_lobby"}
    assert all(row.properties["waited_seconds"] == 300 for row in matched)

    entries = list(db_session.scalars(select(QueueEntry)))
    assert all(entry.status == "matched" for entry in entries)
    assert all(entry.closed_at is None and entry.close_reason is None for entry in entries)


def test_closed_lobby_match_emits_queue_matched_via_closed_lobby(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    start = NOW + timedelta(days=2, hours=8)
    owner_id = make_user(db_session)
    lobby = ClosedLobby(
        owner_id=owner_id,
        format_id=sport_format.id,
        format_version=sport_format.version,
        court_type="PUBLIC",
        payment_split="OWNER_100",
        status="OPEN",
        queue_join_mode="AUTO",
        level="intermediate",
        scheduled_start_at=start,
        scheduled_end_at=start + timedelta(minutes=sport_format.duration_minutes),
        duration_minutes=sport_format.duration_minutes,
        min_players=2,
        max_players=sport_format.total_participants,
    )
    db_session.add(lobby)
    db_session.flush()
    db_session.add(
        ClosedLobbyParticipant(lobby_id=lobby.id, user_id=owner_id, team=1, level="intermediate")
    )
    for _ in range(3):
        user_id = add_player(db_session, sport_format)
        service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()

    result = service.run_once(NOW + timedelta(minutes=5))
    db_session.flush()

    assert result.lobbies_formed == 0
    db_session.refresh(lobby)
    assert lobby.status == "FULL"
    matched = [row for row in all_events(db_session) if row.event_name == "queue_matched"]
    assert len(matched) == 3
    assert {row.properties["via"] for row in matched} == {"closed_lobby"}
    assert {row.properties["closed_lobby_id"] for row in matched} == {str(lobby.id)}
    assert all(row.properties["lobby_id"] is None for row in matched)
    assert "lobby_created" not in event_names(all_events(db_session))
    assert "match_created" not in event_names(all_events(db_session))


# --- Cancelamento do lobby invalida o encaixe ------------------------------


def test_cancelled_lobby_emits_invalidated_per_matched_entry(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    for _ in range(4):
        user_id = add_player(db_session, sport_format)
        service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()
    service.run_once(NOW + timedelta(minutes=5))
    db_session.flush()

    lobby = db_session.scalar(select(Lobby))
    match = db_session.scalar(select(Match))
    assert lobby is not None and match is not None
    advance_moment = ensure_utc(lobby.scheduled_start_at) - timedelta(minutes=30)
    MatchService(db_session).advance(advance_moment)
    db_session.flush()

    after_dissolve = events_since(db_session, advance_moment)
    names = event_names(after_dissolve)
    assert names.count("queue_match_invalidated") == 4
    assert names.count("lobby_cancelled") == 1
    assert "queue_cancelled" not in names
    assert "queue_expired" not in names
    invalidated = [row for row in after_dissolve if row.event_name == "queue_match_invalidated"]
    assert {row.properties["lobby_id"] for row in invalidated} == {str(lobby.id)}
    assert {row.properties["reason"] for row in invalidated} == {"confirmation_deadline"}

    db_session.refresh(lobby)
    assert lobby.status == "cancelled"
    entries = list(db_session.scalars(select(QueueEntry)))
    assert all(entry.status == "expired" for entry in entries)
    assert all(entry.close_reason == "expired" for entry in entries)


# --- Idempotência e rollback ----------------------------------------------


def test_repeating_same_selection_does_not_duplicate_events(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    user_id = add_player(db_session, sport_format)
    service.replace_targets(user_id, [(sport_format.id, "casual")], now=NOW)
    db_session.flush()
    assert len(all_events(db_session)) == 1

    service.replace_targets(user_id, [(sport_format.id, "casual")], now=NOW + timedelta(minutes=1))
    db_session.flush()
    assert len(all_events(db_session)) == 1

    recorder = AnalyticsRecorder(db_session)
    for _ in range(2):
        recorder.record(
            event_name="queue_joined",
            event_id="manual:joined",
            occurred_at=NOW,
            properties={"entry_id": "manual"},
        )
    db_session.flush()
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(AnalyticsEvent)
            .where(AnalyticsEvent.event_id == "manual:joined")
        )
        == 1
    )


def test_rollback_drops_domain_events(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    user_id = add_player(db_session, sport_format)
    before = db_session.scalar(select(func.count()).select_from(AnalyticsEvent))

    savepoint = db_session.begin_nested()
    service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()
    inside = db_session.scalar(select(func.count()).select_from(AnalyticsEvent))
    assert inside == (before or 0) + 1
    savepoint.rollback()

    assert db_session.scalar(select(func.count()).select_from(AnalyticsEvent)) == before


# --- Concorrência: matched nunca é cancelada -------------------------------


def test_matched_entry_survives_leave_and_replace(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    user_ids = []
    for _ in range(4):
        user_id = add_player(db_session, sport_format)
        user_ids.append(user_id)
        service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()
    service.run_once(NOW + timedelta(minutes=5))
    db_session.flush()

    target = db_session.scalar(select(QueueEntry).where(QueueEntry.user_id == user_ids[0]))
    assert target is not None and target.status == "matched"

    # A linha foi pareada concorrentemente: nem ``leave`` nem ``PUT`` a fecham.
    assert service.leave(user_ids[0]) is False
    service.replace_targets(user_ids[0], [], now=NOW + timedelta(minutes=6))
    db_session.flush()

    db_session.refresh(target)
    assert target.status == "matched"
    assert target.close_reason is None
    assert target.closed_at is None
    assert "queue_cancelled" not in event_names(all_events(db_session))


def test_close_reason_constraint_rejects_invalid_value(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    user_id = add_player(db_session, sport_format)
    entry = service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()

    entry.status = "cancelled"
    entry.close_reason = "invented"
    entry.closed_at = NOW
    with pytest.raises(IntegrityError):
        db_session.flush()


# --- PII -------------------------------------------------------------------


def test_event_payload_never_contains_pii(db_session: Session) -> None:
    service = MatchmakingService(db_session)
    sport_format = make_format(db_session)
    user_ids = [add_player(db_session, sport_format) for _ in range(5)]
    for user_id in user_ids:
        service.enqueue(user_id, sport_format.id, now=NOW)
    db_session.flush()
    # PUT com saída (``queue_cancelled``) e preservação (``queue_updated``).
    service.replace_targets(user_ids[0], [], now=NOW + timedelta(minutes=1))
    service.replace_targets(
        user_ids[1],
        [(sport_format.id, "casual")],
        court_preferences={(sport_format.id, "casual"): "PUBLIC_ONLY"},
        now=NOW + timedelta(minutes=1),
    )
    db_session.flush()
    service.run_once(NOW + timedelta(minutes=5))
    db_session.flush()
    lobby = db_session.scalar(select(Lobby))
    assert lobby is not None
    MatchService(db_session).advance(ensure_utc(lobby.scheduled_start_at) - timedelta(minutes=30))
    db_session.flush()

    rows = all_events(db_session)
    assert rows
    names = set(event_names(rows))
    assert {"queue_joined", "queue_cancelled", "queue_updated", "queue_matched"} <= names
    assert {"lobby_created", "match_created", "lobby_cancelled"} <= names
    assert "queue_match_invalidated" in names
    for row in rows:
        # Falha se qualquer chave proibida aparecer, em qualquer profundidade.
        assert_no_pii(row.properties)
        assert "email" not in row.properties
        assert "lat" not in row.properties
        assert "lng" not in row.properties

    with pytest.raises(AnalyticsPropertyError):
        AnalyticsRecorder(db_session).record(
            event_name="queue_joined",
            event_id="pii:test",
            occurred_at=NOW,
            properties={"entry_id": "x", "email": "jogador@example.com"},
        )
    with pytest.raises(AnalyticsPropertyError):
        AnalyticsRecorder(db_session).record(
            event_name="queue_joined",
            event_id="pii:nested",
            occurred_at=NOW,
            properties={"entry_id": "x", "context": [{"phone": "11999999999"}]},
        )


# --- Worker: lote, retry e no-op ------------------------------------------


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


def record_sample(session: Session, *, count: int = 2) -> list[AnalyticsEvent]:
    user_id = make_user(session)
    recorder = AnalyticsRecorder(session)
    for index in range(count):
        recorder.record(
            event_name="queue_joined",
            event_id=f"entry-{index}:joined",
            occurred_at=NOW + timedelta(seconds=index),
            properties={"entry_id": f"entry-{index}", "format_id": "format"},
            user_id=user_id,
        )
    session.flush()
    return all_events(session)


def test_drain_sends_batch_once_and_marks_processed(db_session: Session) -> None:
    rows = record_sample(db_session)
    sender = RecordingSender()

    report = drain_analytics_outbox(db_session, sender, batch_size=10, now=NOW + timedelta(hours=1))
    assert (report.selected, report.sent, report.failed) == (2, 2, 0)
    assert len(sender.batches) == 1
    batch = sender.batches[0]
    assert [item["event"] for item in batch] == ["queue_joined", "queue_joined"]
    assert batch[0]["properties"]["$insert_id"] == rows[0].event_id
    assert batch[0]["distinct_id"] == str(rows[0].user_id)
    assert batch[0]["timestamp"] == ensure_utc(rows[0].occurred_at).isoformat()

    for row in rows:
        assert row.processed_at is not None

    second = drain_analytics_outbox(db_session, sender, batch_size=10, now=NOW + timedelta(hours=2))
    assert second.selected == 0
    assert len(sender.batches) == 1


def test_drain_failure_keeps_row_and_retries_without_duplicating(db_session: Session) -> None:
    rows = record_sample(db_session, count=1)
    failing = FailingSender()
    first_moment = NOW + timedelta(hours=1)

    report = drain_analytics_outbox(db_session, failing, batch_size=10, now=first_moment)
    assert report.failed == 1
    row = db_session.get(AnalyticsEvent, rows[0].id)
    assert row is not None
    assert row.processed_at is None
    assert row.attempts == 1
    assert row.last_error is not None
    assert row.next_attempt_at is not None

    # Backoff ativo: o mesmo instante não seleciona a linha de novo.
    again = drain_analytics_outbox(db_session, failing, batch_size=10, now=first_moment)
    assert again.selected == 0
    assert len(failing.batches) == 1

    sender = RecordingSender()
    later = first_moment + timedelta(minutes=5)
    retried = drain_analytics_outbox(db_session, sender, batch_size=10, now=later)
    assert retried.sent == 1
    assert len(sender.batches) == 1
    # O mesmo ``$insert_id`` faz o PostHog descartar a repetição.
    assert (
        sender.batches[0][0]["properties"]["$insert_id"]
        == failing.batches[0][0]["properties"]["$insert_id"]
    )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(AnalyticsEvent)
            .where(AnalyticsEvent.event_id == rows[0].event_id)
        )
        == 1
    )


def _worker_engine() -> Any:
    engine = create_engine(
        "sqlite+pysqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    return engine


def test_worker_without_key_is_noop() -> None:
    engine = _worker_engine()
    session_factory = sessionmaker(bind=engine)
    try:
        with session_factory() as session:
            record_sample(session, count=1)
            session.commit()

        settings = get_settings().model_copy(update={"posthog_project_api_key": SecretStr("")})
        worker = AnalyticsOutboxWorker(
            settings, session_factory=session_factory, now=lambda: NOW + timedelta(hours=1)
        )
        assert worker.run_cycle() is None

        with session_factory() as session:
            row = session.scalar(select(AnalyticsEvent))
            assert row is not None
            assert row.processed_at is None
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


def test_worker_with_key_sends_batch_once() -> None:
    engine = _worker_engine()
    session_factory = sessionmaker(bind=engine)
    sender = RecordingSender()
    try:
        with session_factory() as session:
            record_sample(session, count=2)
            session.commit()

        settings = get_settings().model_copy(
            update={"posthog_project_api_key": SecretStr("phc_test")}
        )
        worker = AnalyticsOutboxWorker(
            settings,
            session_factory=session_factory,
            sender_factory=lambda _settings: sender,
            now=lambda: NOW + timedelta(hours=1),
        )
        report = worker.run_cycle()
        assert report is not None
        assert (report.selected, report.sent) == (2, 2)
        assert len(sender.batches) == 1

        second = worker.run_cycle()
        assert second is not None and second.selected == 0
        assert len(sender.batches) == 1
        with session_factory() as session:
            processed = session.scalar(
                select(func.count())
                .select_from(AnalyticsEvent)
                .where(AnalyticsEvent.processed_at.is_not(None))
            )
            assert processed == 2
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


def test_posthog_payload_shape(db_session: Session) -> None:
    rows = record_sample(db_session, count=1)
    payload = posthog_event(rows[0])
    assert payload["event"] == "queue_joined"
    assert payload["distinct_id"] == str(rows[0].user_id)
    assert payload["properties"]["event_id"] == rows[0].event_id
    assert payload["properties"]["$insert_id"] == rows[0].event_id
    assert "api_key" not in payload
