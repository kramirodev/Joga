"""Eventos de negócio do painel administrativo: contrato, cursor e filtros."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.activity.queries import (
    ActivityFilters,
    InvalidCursor,
    decode_cursor,
    encode_cursor,
    list_events,
)
from app.modules.bookings.models import BookingEvent, BookingParticipant
from app.modules.closed_lobbies.models import ClosedLobby
from app.modules.identity.models import AuditLog, User
from app.modules.matches.models import Match, MatchStateTransition
from app.modules.matchmaking.models import Lobby, LobbyParticipant
from app.modules.profile.models import SportFormat
from tests.helpers_results import make_format, make_token

URL = "/api/v1/admin/events"
BASE = datetime(2026, 11, 10, 20, 0, tzinfo=UTC)


def api_client(client: TestClient, db_session: Session, *, admin_id: uuid.UUID) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    settings = Settings(_env_file=None, platform_admins=str(admin_id))
    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: settings
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def add_user(session: Session) -> User:
    user = User(status="active")
    session.add(user)
    session.flush()
    return user


def add_match(session: Session, *, format_row: SportFormat) -> Match:
    start = BASE + timedelta(days=1)
    lobby = Lobby(
        format_id=format_row.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="scheduled",
        court_preference="ANY",
        scheduled_start_at=start,
        scheduled_end_at=start + timedelta(minutes=60),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        algorithm_version="level_v1",
    )
    session.add(lobby)
    session.flush()
    match = Match(
        lobby_id=lobby.id,
        state="FINALIZED",
        scheduled_start_at=start,
        scheduled_end_at=start + timedelta(minutes=60),
        confirmation_deadline=start - timedelta(days=1),
        check_in_opens_at=start - timedelta(hours=1),
        check_in_deadline=start - timedelta(minutes=30),
        substitution_deadline=start - timedelta(minutes=15),
    )
    session.add(match)
    session.flush()
    return match


def add_transition(
    session: Session,
    *,
    match_id: uuid.UUID,
    to_state: str,
    at: datetime,
    from_state: str | None = None,
    reason: str | None = None,
    transition_id: uuid.UUID | None = None,
) -> MatchStateTransition:
    row = MatchStateTransition(
        id=transition_id or uuid.uuid4(),
        match_id=match_id,
        from_state=from_state,
        to_state=to_state,
        reason=reason,
        created_at=at,
    )
    session.add(row)
    session.flush()
    return row


def add_booking_event(
    session: Session,
    *,
    booking_id: uuid.UUID,
    event_type: str,
    at: datetime,
    from_status: str | None = None,
    to_status: str | None = None,
    details: dict[str, object] | None = None,
) -> BookingEvent:
    row = BookingEvent(
        booking_id=booking_id,
        event_type=event_type,
        from_status=from_status,
        to_status=to_status,
        details=details,
        created_at=at,
    )
    session.add(row)
    session.flush()
    return row


def add_closed_lobby(
    session: Session,
    *,
    format_row: SportFormat,
    owner_id: uuid.UUID,
    created_at: datetime,
    cancelled_at: datetime | None = None,
) -> ClosedLobby:
    status = "CANCELLED" if cancelled_at is not None else "OPEN"
    row = ClosedLobby(
        owner_id=owner_id,
        format_id=format_row.id,
        format_version=1,
        court_type="PUBLIC",
        payment_split="OWNER_100",
        status=status,
        queue_join_mode="CLOSED",
        level="intermediate",
        scheduled_start_at=BASE + timedelta(days=1),
        scheduled_end_at=BASE + timedelta(days=1, minutes=60),
        duration_minutes=60,
        min_players=2,
        max_players=10,
        created_at=created_at,
        updated_at=created_at,
        cancelled_at=cancelled_at,
    )
    session.add(row)
    session.flush()
    return row


def add_presence(
    session: Session,
    *,
    booking_id: uuid.UUID,
    pre_checked_in_at: datetime | None = None,
    presence_status: str = "PENDING",
    presence_confirmed_at: datetime | None = None,
) -> BookingParticipant:
    row = BookingParticipant(
        booking_id=booking_id,
        user_id=uuid.uuid4(),
        seat=1,
        contribution_cents=0,
        presence_status=presence_status,
        pre_checked_in_at=pre_checked_in_at,
        presence_confirmed_at=presence_confirmed_at,
    )
    session.add(row)
    session.flush()
    return row


def test_cursor_roundtrip_and_invalid() -> None:
    moment = datetime(2026, 11, 10, 20, 30, tzinfo=UTC)
    cursor = encode_cursor(moment, "match:abc-123")
    assert decode_cursor(cursor) == (moment, "match:abc-123")

    with pytest.raises(InvalidCursor):
        decode_cursor("not-base64")
    with pytest.raises(InvalidCursor):
        decode_cursor("aGVsbG8=")


def test_normalization_is_stable_and_has_no_pii(db_session: Session) -> None:
    format_row = make_format(db_session, sport_slug="futebol")[1]
    match = add_match(db_session, format_row=format_row)
    add_transition(
        db_session,
        match_id=match.id,
        from_state="RESULT_PENDING",
        to_state="FINALIZED",
        reason="scheduled_end",
        at=BASE,
    )
    booking_id = uuid.uuid4()
    add_booking_event(
        db_session,
        booking_id=booking_id,
        event_type="booking.created",
        from_status=None,
        to_status="REQUESTED",
        at=BASE + timedelta(minutes=5),
        details={"email": "leak@example.com", "phone": "+5511999999999"},
    )
    db_session.commit()

    page = list_events(db_session, ActivityFilters(to_at=BASE + timedelta(hours=1)), limit=10)

    assert page.next_cursor is None
    assert [event.type for event in page.events] == ["booking.created", "match.finalized"]

    match_event = page.events[1]
    assert match_event.id.startswith("match:")
    assert match_event.summary == "Partida finalizada"
    assert match_event.entity_ids[0] == str(match.id)
    assert match_event.properties == {
        "from_state": "RESULT_PENDING",
        "to_state": "FINALIZED",
        "reason_code": "scheduled_end",
    }

    booking_event = page.events[0]
    assert booking_event.id.startswith("booking:")
    assert booking_event.summary == "Reserva criada"
    assert booking_event.entity_ids == [str(booking_id)]
    assert booking_event.properties == {"to_status": "REQUESTED"}
    serialized = page.model_dump_json()
    assert "leak@example.com" not in serialized
    assert "+5511999999999" not in serialized
    assert "email" not in serialized.lower()
    assert "phone" not in serialized.lower()


def test_presence_and_closed_lobby_sources(db_session: Session) -> None:
    format_row = make_format(db_session, sport_slug="futebol")[1]
    owner = add_user(db_session)
    booking_id = uuid.uuid4()
    match = add_match(db_session, format_row=format_row)
    member = LobbyParticipant(
        lobby_id=match.lobby_id,
        user_id=uuid.uuid4(),
        team=1,
        level="intermediate",
        created_at=BASE + timedelta(minutes=3),
    )
    db_session.add(member)
    closed = add_closed_lobby(
        db_session,
        format_row=format_row,
        owner_id=owner.id,
        created_at=BASE,
        cancelled_at=BASE + timedelta(minutes=30),
    )
    participant = add_presence(
        db_session,
        booking_id=booking_id,
        pre_checked_in_at=BASE + timedelta(minutes=1),
        presence_status="PRESENT",
        presence_confirmed_at=BASE + timedelta(minutes=2),
    )
    db_session.commit()

    page = list_events(db_session, ActivityFilters(to_at=BASE + timedelta(hours=1)), limit=20)
    assert [event.type for event in page.events] == [
        "closed_lobby.cancelled",
        "lobby.participant_joined",
        "presence.confirmed",
        "presence.checked_in",
        "closed_lobby.created",
    ]

    joined = list_events(db_session, ActivityFilters(type="lobby.participant_joined"), limit=10)
    assert [event.type for event in joined.events] == ["lobby.participant_joined"]
    assert joined.events[0].entity_ids == [str(match.lobby_id), str(member.id)]
    assert joined.events[0].properties == {"team": "1", "level": "intermediate"}

    presence = list_events(
        db_session, ActivityFilters(source="presence", entity_id=booking_id), limit=10
    )
    assert [event.type for event in presence.events] == [
        "presence.confirmed",
        "presence.checked_in",
    ]
    assert presence.events[0].entity_ids == [str(booking_id), str(participant.id)]
    assert presence.events[0].properties == {}

    compact = str(closed.id).replace("-", "")
    cancelled = list_events(
        db_session,
        ActivityFilters(type="closed_lobby.cancelled", entity_id=closed.id),
        limit=10,
    )
    assert [event.id for event in cancelled.events] == [f"closed_lobby:{compact}:cancelled"]
    assert cancelled.events[0].properties == {
        "court_type": "PUBLIC",
        "payment_split": "OWNER_100",
        "level": "intermediate",
    }


def test_filters_source_type_and_entity(db_session: Session) -> None:
    format_row = make_format(db_session, sport_slug="futebol")[1]
    first = add_match(db_session, format_row=format_row)
    second = add_match(db_session, format_row=format_row)
    add_transition(db_session, match_id=first.id, to_state="PENDING_CONFIRMATION", at=BASE)
    add_transition(
        db_session, match_id=second.id, to_state="CANCELLED", at=BASE + timedelta(hours=1)
    )
    add_booking_event(
        db_session,
        booking_id=uuid.uuid4(),
        event_type="booking.created",
        to_status="REQUESTED",
        at=BASE + timedelta(hours=2),
    )
    db_session.commit()

    only_booking = list_events(db_session, ActivityFilters(source="booking"), limit=10)
    assert [event.type for event in only_booking.events] == ["booking.created"]

    only_type = list_events(db_session, ActivityFilters(type="match.cancelled"), limit=10)
    assert [event.type for event in only_type.events] == ["match.cancelled"]

    only_entity = list_events(
        db_session, ActivityFilters(source="match", entity_id=first.id), limit=10
    )
    assert [event.type for event in only_entity.events] == ["match.pending_confirmation"]

    windowed = list_events(
        db_session,
        ActivityFilters(
            from_at=BASE + timedelta(minutes=90),
            to_at=BASE + timedelta(hours=3),
        ),
        limit=10,
    )
    assert [event.type for event in windowed.events] == ["booking.created"]


def test_pagination_orders_and_never_repeats(db_session: Session) -> None:
    format_row = make_format(db_session, sport_slug="futebol")[1]
    match = add_match(db_session, format_row=format_row)
    shared = BASE + timedelta(hours=1)
    moments = [BASE, shared, shared, shared, BASE + timedelta(hours=2)]
    for index, moment in enumerate(moments):
        add_transition(
            db_session,
            match_id=match.id,
            to_state="READY",
            at=moment,
            transition_id=uuid.UUID(int=index + 1),
        )
    db_session.commit()

    seen: list[tuple[datetime, str]] = []
    cursor = None
    pages = 0
    while True:
        page = list_events(db_session, ActivityFilters(source="match"), limit=2, cursor=cursor)
        seen.extend((event.occurred_at, event.id) for event in page.events)
        pages += 1
        if page.next_cursor is None:
            break
        cursor = decode_cursor(page.next_cursor)
        assert pages < 10

    assert pages == 3
    assert len(seen) == 5
    assert len({event_id for _, event_id in seen}) == 5
    assert seen == sorted(seen, reverse=True)


def test_api_entity_filter_and_pagination(client: TestClient, db_session: Session) -> None:
    format_row = make_format(db_session, sport_slug="futebol")[1]
    first = add_match(db_session, format_row=format_row)
    second = add_match(db_session, format_row=format_row)
    for index, moment in enumerate(
        (BASE, BASE + timedelta(minutes=1), BASE + timedelta(minutes=2))
    ):
        add_transition(
            db_session,
            match_id=first.id,
            to_state="READY",
            at=moment,
            transition_id=uuid.UUID(int=index + 10),
        )
    add_transition(db_session, match_id=second.id, to_state="CANCELLED", at=BASE)
    admin = add_user(db_session)
    db_session.commit()
    api = api_client(client, db_session, admin_id=admin.id)
    headers = bearer(make_token(db_session, admin.id))

    seen: list[str] = []
    cursor: str | None = None
    for _ in range(5):
        params: dict[str, str] = {
            "source": "match",
            "entity_id": str(first.id),
            "limit": "1",
        }
        if cursor is not None:
            params["cursor"] = cursor
        response = api.get(URL, params=params, headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        assert len(body["events"]) == 1
        event = body["events"][0]
        assert event["entity_ids"][0] == str(first.id)
        seen.append(event["id"])
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert len(seen) == 3
    assert len(set(seen)) == 3
    assert cursor is None


def test_auth_audit_and_invalid_filters(client: TestClient, db_session: Session) -> None:
    admin = add_user(db_session)
    player = add_user(db_session)
    db_session.commit()
    api = api_client(client, db_session, admin_id=admin.id)

    assert client.get(URL).status_code == 401

    denied = api.get(URL, headers=bearer(make_token(db_session, player.id)))
    assert denied.status_code == 403
    assert denied.json() == {"detail": {"code": "forbidden"}}

    allowed = api.get(URL, headers=bearer(make_token(db_session, admin.id)))
    assert allowed.status_code == 200, allowed.text
    assert allowed.json() == {"events": [], "next_cursor": None}

    audit = db_session.scalar(select(AuditLog).where(AuditLog.action == "events.query"))
    assert audit is not None
    assert audit.resource_type == "events"
    assert audit.details is not None
    assert audit.details["count"] == 0
    assert audit.details["limit"] == 50

    invalid_source = api.get(
        URL, params={"source": "nope"}, headers=bearer(make_token(db_session, admin.id))
    )
    assert invalid_source.status_code == 400
    assert invalid_source.json() == {"detail": {"code": "invalid_source"}}

    invalid_type = api.get(
        URL, params={"type": "nope"}, headers=bearer(make_token(db_session, admin.id))
    )
    assert invalid_type.status_code == 400
    assert invalid_type.json() == {"detail": {"code": "invalid_type"}}

    mismatched = api.get(
        URL,
        params={"source": "match", "type": "booking.created"},
        headers=bearer(make_token(db_session, admin.id)),
    )
    assert mismatched.status_code == 400
    assert mismatched.json() == {"detail": {"code": "invalid_type"}}

    invalid_cursor = api.get(
        URL, params={"cursor": "garbage"}, headers=bearer(make_token(db_session, admin.id))
    )
    assert invalid_cursor.status_code == 400
    assert invalid_cursor.json() == {"detail": {"code": "invalid_cursor"}}

    invalid_range = api.get(
        URL,
        params={
            "from": (BASE + timedelta(hours=1)).isoformat(),
            "to": BASE.isoformat(),
        },
        headers=bearer(make_token(db_session, admin.id)),
    )
    assert invalid_range.status_code == 400
    assert invalid_range.json() == {"detail": {"code": "invalid_time_range"}}

    for bad_limit in ("0", "101"):
        out_of_range = api.get(
            URL,
            params={"limit": bad_limit},
            headers=bearer(make_token(db_session, admin.id)),
        )
        assert out_of_range.status_code == 422

    presence = api.get(
        URL,
        params={"source": "presence", "limit": "100"},
        headers=bearer(make_token(db_session, admin.id)),
    )
    assert presence.status_code == 200, presence.text
