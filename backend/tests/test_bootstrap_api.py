"""Bootstrap da home: contrato, autorização, tolerância e isolamento."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_PHONE_HASH_SECRET
from app.infrastructure.database.dependency import get_session
from app.modules.identity.clock import utcnow
from app.modules.lobby_keys.service import grant as grant_lobby_key
from app.modules.matchmaking.models import QueueEntry
from app.modules.notifications.service import NotificationService
from app.modules.privacy.models import UserInstallationSignal
from app.modules.privacy.service import PrivacyService
from app.modules.profile.models import SportFormat, UserRegion, UserSportProfile
from app.modules.referrals.service import hash_installation
from app.modules.season.models import Badge, PlayerBadge
from app.modules.season.service import active_season, progress_for
from app.modules.tickets.service import grant as grant_ticket
from tests.helpers_results import make_format, make_token, make_user

NOW = datetime.now(UTC)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def seed_profile(session: Session, user_id: uuid.UUID) -> SportFormat:
    _, sport_format = make_format(session)
    session.add(
        UserSportProfile(
            user_id=user_id,
            format_id=sport_format.id,
            level="intermediate",
            court_preference="ANY",
        )
    )
    session.add(
        UserRegion(
            user_id=user_id,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=25,
            center_lat=-23.55,
            center_lng=-46.63,
        )
    )
    session.flush()
    return sport_format


def seed_equipped_badge(session: Session, user_id: uuid.UUID, *, code: str) -> Badge:
    season = active_season(session, utcnow())
    badge = Badge(code=code, name=code.title(), kind="season", season_id=season.id)
    session.add(badge)
    session.flush()
    session.add(
        PlayerBadge(
            user_id=user_id,
            badge_id=badge.id,
            equipped_slot=1,
            awarded_at=utcnow(),
        )
    )
    session.flush()
    return badge


def seed_queue(
    session: Session,
    user_id: uuid.UUID,
    sport_format: SportFormat,
) -> QueueEntry:
    entry = QueueEntry(
        user_id=user_id,
        format_id=sport_format.id,
        mode="casual",
        court_preference="ANY",
        level="intermediate",
        status="waiting",
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=25,
        created_at=NOW,
        expires_at=NOW + timedelta(hours=2),
    )
    session.add(entry)
    session.flush()
    return entry


def seed_wallet(session: Session, user_id: uuid.UUID, tickets: int) -> None:
    grant_ticket(
        session,
        user_id,
        tickets,
        source="admin",
        idempotency_key=f"bootstrap-test-{user_id}",
    )


def seed_lobby_key(session: Session, user_id: uuid.UUID) -> None:
    grant_lobby_key(
        session,
        user_id=user_id,
        source="admin",
        expires_at=NOW + timedelta(days=30),
        now=NOW,
    )


def seed_unread_notification(session: Session, user_id: uuid.UUID) -> None:
    NotificationService(session).create(
        user_id=user_id,
        kind="match",
        title="Partida encontrada",
        body="Sua partida está agendada.",
        idempotency_key=f"bootstrap-notification-{user_id}",
    )


def test_bootstrap_requires_token(api: TestClient) -> None:
    response = api.get("/api/v1/me/bootstrap")
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "invalid_token"


def test_bootstrap_returns_complete_shape(api: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    sport_format = seed_profile(db_session, user_id)
    season = active_season(db_session, utcnow())
    progress_for(db_session, user_id, season).xp_total = 450
    seed_equipped_badge(db_session, user_id, code="trono")
    seed_wallet(db_session, user_id, 3)
    seed_lobby_key(db_session, user_id)
    seed_queue(db_session, user_id, sport_format)
    seed_unread_notification(db_session, user_id)
    db_session.commit()

    response = api.get("/api/v1/me/bootstrap", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["schema_version"] == 1
    assert body["partial"] is False
    assert set(body) == {
        "schema_version",
        "generated_at",
        "partial",
        "profile",
        "wallet",
        "lobby_keys",
        "progress",
        "season_pass",
        "queue",
        "notifications",
        "privacy",
    }

    assert body["profile"]["available"] is True
    profile = body["profile"]["data"]
    assert profile["user_id"] == str(user_id)
    assert profile["sports"][0]["sport_slug"] == "futebol"
    assert profile["region"]["radius_km"] == 25

    assert body["wallet"]["available"] is True
    assert body["wallet"]["data"] == {
        "balance": 3,
        "source": "ledger",
        "active_lots": 1,
        "next_expiry_at": None,
    }

    assert body["lobby_keys"]["available"] is True
    assert body["lobby_keys"]["data"]["balance"] == 1

    assert body["progress"]["available"] is True
    progress = body["progress"]["data"]
    assert progress["xp_total"] == 450
    assert progress["level"] == 3
    assert progress["tier"] == "bronze"
    assert progress["equipped_badges"][0]["code"] == "trono"
    assert progress["equipped_badges"][0]["slot"] == 1

    assert body["season_pass"]["available"] is True
    season_pass = body["season_pass"]["data"]
    assert set(season_pass) == {
        "active",
        "source",
        "status",
        "expires_at",
        "season_pass_id",
        "purchase_available",
    }
    assert season_pass["active"] is False
    assert season_pass["source"] is None
    assert season_pass["purchase_available"] is False

    assert body["queue"]["available"] is True
    queue = body["queue"]["data"]
    assert queue["state"] == "waiting"
    assert queue["waiting_count"] == 1
    assert queue["matched_count"] == 0
    assert queue["current_match"] is None

    assert body["notifications"]["available"] is True
    assert body["notifications"]["data"]["unread_count"] == 1
    assert body["privacy"]["available"] is True
    assert body["privacy"]["data"] == {"can_delete_account": True}
    assert body["privacy"]["can_delete_account"] is True
    assert response.headers["Cache-Control"] == "no-store"


def test_bootstrap_block_failure_is_isolated(
    api: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.api.v1 import bootstrap

    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    seed_wallet(db_session, user_id, 2)
    seed_lobby_key(db_session, user_id)
    db_session.commit()

    def explode(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("boom: detalhe interno que não deve vazar")

    monkeypatch.setattr(bootstrap, "_profile_data", explode)

    response = api.get("/api/v1/me/bootstrap", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["partial"] is True
    assert body["profile"] == {
        "available": False,
        "error": "unavailable",
        "data": None,
    }
    assert body["wallet"]["available"] is True
    assert body["lobby_keys"]["available"] is True
    assert "boom" not in response.text
    assert "RuntimeError" not in response.text


def test_bootstrap_does_not_leak_other_user(
    api: TestClient,
    db_session: Session,
) -> None:
    first = make_user(db_session)
    second = make_user(db_session)
    first_token = make_token(db_session, first)
    second_format = seed_profile(db_session, second)
    seed_wallet(db_session, first, 2)
    seed_wallet(db_session, second, 7)
    seed_lobby_key(db_session, first)
    seed_lobby_key(db_session, second)
    seed_equipped_badge(db_session, first, code="trono")
    second_badge = seed_equipped_badge(db_session, second, code="fundador")
    seed_queue(db_session, first, second_format)
    seed_queue(db_session, second, second_format)
    seed_unread_notification(db_session, second)
    db_session.commit()

    response = api.get("/api/v1/me/bootstrap", headers=bearer(first_token))
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["profile"]["data"]["user_id"] == str(first)
    assert body["wallet"]["data"]["balance"] == 2
    assert body["lobby_keys"]["data"]["balance"] == 1
    assert [item["badge_id"] for item in body["progress"]["data"]["equipped_badges"]] != [
        str(second_badge.id)
    ]
    assert body["queue"]["data"]["waiting_count"] == 1
    assert body["notifications"]["data"]["unread_count"] == 0
    assert str(second) not in response.text
    assert str(second_badge.id) not in response.text


def _count_queries(session: Session) -> tuple[list[str], object]:
    statements: list[str] = []
    bind = session.get_bind()

    def before_cursor_execute(
        _conn: object,
        _cursor: object,
        statement: str,
        _parameters: object,
        _context: object,
        _executemany: object,
    ) -> None:
        statements.append(statement)

    event.listen(bind, "before_cursor_execute", before_cursor_execute)
    return statements, before_cursor_execute


def test_bootstrap_collapses_http_round_trips_and_keeps_queries_bounded(
    api: TestClient,
    db_session: Session,
) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    sport_format = seed_profile(db_session, user_id)
    seed_wallet(db_session, user_id, 3)
    seed_lobby_key(db_session, user_id)
    seed_equipped_badge(db_session, user_id, code="trono")
    seed_queue(db_session, user_id, sport_format)
    db_session.commit()

    statements, listener = _count_queries(db_session)
    try:
        bootstrap_response = api.get("/api/v1/me/bootstrap", headers=bearer(token))
    finally:
        event.remove(db_session.get_bind(), "before_cursor_execute", listener)
    assert bootstrap_response.status_code == 200, bootstrap_response.text
    bootstrap_queries = len(statements)

    # Os endpoints que a home já chama hoje (um HTTP cada) para o mesmo estado.
    endpoints = [
        "/api/v1/me/profile",
        "/api/v1/me/tickets",
        "/api/v1/me/progress",
        "/api/v1/me/lobby-keys",
        "/api/v1/me/season-pass",
        "/api/v1/matchmaking/queue",
        "/api/v1/me/notifications/unread-count",
    ]
    statements, listener = _count_queries(db_session)
    try:
        for path in endpoints:
            response = api.get(path, headers=bearer(token))
            assert response.status_code == 200, (path, response.text)
    finally:
        event.remove(db_session.get_bind(), "before_cursor_execute", listener)
    individual_queries = len(statements)

    assert bootstrap_queries > 0
    assert bootstrap_queries <= individual_queries, (
        f"bootstrap={bootstrap_queries} queries; endpoints individuais={individual_queries} queries"
    )


def test_bootstrap_hides_delete_for_restricted_account(
    api: TestClient,
    db_session: Session,
) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    installation_hash = hash_installation(
        "device-restricted",
        DEFAULT_PHONE_HASH_SECRET,
    )
    db_session.add(
        UserInstallationSignal(
            user_id=user_id,
            installation_hash=installation_hash,
        )
    )
    db_session.flush()
    PrivacyService(
        db_session,
        secret=DEFAULT_PHONE_HASH_SECRET,
    ).create_restriction_targets(user_id)
    db_session.commit()

    response = api.get("/api/v1/me/bootstrap", headers=bearer(token))

    assert response.status_code == 200, response.text
    assert response.json()["privacy"]["data"]["can_delete_account"] is False
    assert response.json()["privacy"]["can_delete_account"] is False
