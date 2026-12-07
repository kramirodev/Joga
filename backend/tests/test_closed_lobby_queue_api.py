"""Lobby fechado aberto à fila casual (ADR 0081, fase 2B3)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_TOKEN_HASH_SECRET
from app.infrastructure.database.dependency import get_session
from app.modules.catalog_v2.models import CatalogV2SeasonPass
from app.modules.catalog_v2.seed import get_active_product, seed_catalog_v2
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyJoinRequest,
    ClosedLobbyParticipant,
)
from app.modules.closed_lobbies.service import minimum_tickets_for_format
from app.modules.identity.models import User
from app.modules.identity.sessions import SessionService
from app.modules.lobby_keys.service import grant as grant_lobby_key
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.matchmaking.service import MatchmakingService
from app.modules.profile.models import (
    Availability,
    SportFormat,
    UserRegion,
    UserSportProfile,
)
from app.modules.tickets.models import TicketLot
from tests.helpers_results import make_format

NOW = datetime.now(UTC)
RUN_NOW = datetime(2026, 11, 3, 10, 0, tzinfo=UTC)
SLOT_START = datetime(2026, 11, 3, 21, 0, tzinfo=UTC)  # terça, 18h em São Paulo


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def make_user(session: Session, *, display_name: str | None = None) -> tuple[UUID, str]:
    user = User(status="active")
    session.add(user)
    session.flush()
    if display_name is not None:
        from app.modules.profile.models import UserProfile

        session.add(UserProfile(user_id=user.id, display_name=display_name))
    tokens = SessionService(
        session,
        DEFAULT_TOKEN_HASH_SECRET,
        access_ttl_seconds=600,
        refresh_absolute_ttl_days=30,
        refresh_idle_ttl_days=7,
    ).issue(user.id)
    session.commit()
    return user.id, tokens.access_token


def give_pass(session: Session, user_id: UUID) -> None:
    seed_catalog_v2(session)
    product = get_active_product(session, "passe_temporada")
    assert product is not None
    session.add(
        CatalogV2SeasonPass(
            user_id=user_id,
            product_id=product.id,
            amount_cents=4_249,
            payment_method="pix",
            installments=1,
            catalog_version=2,
            status="active",
            starts_at=NOW - timedelta(days=1),
            ends_at=NOW + timedelta(days=80),
            tickets_granted=6,
        )
    )
    session.commit()


def give_lobby_key(session: Session, user_id: UUID, amount: int = 1) -> None:
    for _ in range(amount):
        grant_lobby_key(
            session,
            user_id=user_id,
            source="admin",
            expires_at=NOW + timedelta(days=90),
        )
    session.commit()


def give_tickets(session: Session, user_id: UUID, amount: int) -> None:
    session.add(
        TicketLot(
            user_id=user_id,
            source="free_level",
            original_amount=amount,
            remaining=amount,
        )
    )
    session.commit()


def create_body(sport_format: SportFormat, **overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "format_id": str(sport_format.id),
        "court_type": "PUBLIC",
        "payment_split": "OWNER_100",
        "level": "intermediate",
        "scheduled_start_at": (NOW + timedelta(days=1)).isoformat(),
        "queue_join_mode": "CLOSED",
    }
    body.update(overrides)
    return body


def create_lobby(
    api: TestClient,
    token: str,
    sport_format: SportFormat,
    **overrides: object,
) -> dict[str, object]:
    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json=create_body(sport_format, **overrides),
    )
    assert response.status_code == 201, response.text
    return response.json()


def error_code(response: Response) -> str:
    return str(response.json()["detail"]["code"])


def make_closed_lobby(
    session: Session,
    sport_format: SportFormat,
    *,
    owner_id: UUID,
    start: datetime = SLOT_START,
    queue_join_mode: str = "AUTO",
    court_type: str = "PUBLIC",
    max_players: int | None = None,
    status: str = "OPEN",
) -> ClosedLobby:
    lobby = ClosedLobby(
        owner_id=owner_id,
        format_id=sport_format.id,
        format_version=sport_format.version,
        court_type=court_type,
        payment_split="OWNER_100",
        status=status,
        queue_join_mode=queue_join_mode,
        level="intermediate",
        scheduled_start_at=start,
        scheduled_end_at=start + timedelta(minutes=sport_format.duration_minutes),
        duration_minutes=sport_format.duration_minutes,
        min_players=2,
        max_players=max_players or sport_format.total_participants,
    )
    session.add(lobby)
    session.flush()
    session.add(
        ClosedLobbyParticipant(
            lobby_id=lobby.id,
            user_id=owner_id,
            team=1,
            level="intermediate",
        )
    )
    session.flush()
    return lobby


def add_queue_player(
    session: Session,
    sport_format: SportFormat,
    *,
    court: str = "ANY",
) -> User:
    user = User(status="active")
    session.add(user)
    session.flush()
    session.add(
        UserSportProfile(
            user_id=user.id,
            format_id=sport_format.id,
            level="intermediate",
            court_preference=court,
        )
    )
    session.add(
        UserRegion(
            user_id=user.id,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=10,
            center_lat=-23.55,
            center_lng=-46.63,
        )
    )
    session.add(
        Availability(
            user_id=user.id,
            weekday=SLOT_START.astimezone(ZoneInfo("America/Sao_Paulo")).isoweekday(),
            start_time=time(18, 0),
            end_time=time(22, 0),
            timezone="America/Sao_Paulo",
        )
    )
    session.flush()
    return user


def enqueue_players(
    session: Session,
    sport_format: SportFormat,
    count: int,
    *,
    mode: str = "casual",
    court: str = "ANY",
) -> list[QueueEntry]:
    service = MatchmakingService(session)
    entries = []
    for _ in range(count):
        user = add_queue_player(session, sport_format, court=court)
        entries.append(service.enqueue(user.id, sport_format.id, mode=mode, now=RUN_NOW))
    session.flush()
    return entries


def test_create_defaults_to_closed_and_lists_mode(api: TestClient, db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner_id, token = make_user(db_session, display_name="Dono")
    give_pass(db_session, owner_id)

    body = create_body(sport_format)
    body.pop("queue_join_mode")
    response = api.post("/api/v1/closed-lobbies", headers=bearer(token), json=body)
    assert response.status_code == 201, response.text
    assert response.json()["queue_join_mode"] == "CLOSED"

    listing = api.get("/api/v1/closed-lobbies", headers=bearer(token))
    assert listing.status_code == 200
    assert listing.json()["items"][0]["queue_join_mode"] == "CLOSED"


def test_auto_fills_closed_lobby_before_new_matchmaking_lobby(
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(db_session, sport_format, owner_id=owner.id)
    entries = enqueue_players(db_session, sport_format, 9)

    result = MatchmakingService(db_session).run_once(RUN_NOW)

    assert result.lobbies_formed == 0
    assert db_session.scalar(select(func.count()).select_from(Lobby)) == 0
    assert db_session.get(ClosedLobby, lobby.id).status == "FULL"  # type: ignore[union-attr]
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ClosedLobbyParticipant)
            .where(ClosedLobbyParticipant.lobby_id == lobby.id)
        )
        == 10
    )
    for entry in entries:
        db_session.refresh(entry)
        assert entry.status == "matched"
        assert entry.closed_lobby_id == lobby.id


def test_ranked_ignores_closed_lobbies(db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(db_session, sport_format, owner_id=owner.id)
    entries = enqueue_players(db_session, sport_format, 10, mode="ranked")

    result = MatchmakingService(db_session).run_once(RUN_NOW)

    assert result.lobbies_formed == 1
    db_session.refresh(lobby)
    assert lobby.status == "OPEN"
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ClosedLobbyParticipant)
            .where(ClosedLobbyParticipant.lobby_id == lobby.id)
        )
        == 1
    )
    for entry in entries:
        db_session.refresh(entry)
        assert entry.status == "matched"
        assert entry.closed_lobby_id is None


def test_suggestions_filter_format_time_and_hide_closed(
    api: TestClient,
    db_session: Session,
) -> None:
    _, first_format = make_format(db_session, sport_slug="futebol")
    _, second_format = make_format(db_session, sport_slug="basquete")
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    start = NOW + timedelta(days=2)
    auto = make_closed_lobby(
        db_session,
        first_format,
        owner_id=owner.id,
        start=start,
        queue_join_mode="AUTO",
    )
    approval = make_closed_lobby(
        db_session,
        first_format,
        owner_id=owner.id,
        start=start + timedelta(hours=2),
        queue_join_mode="APPROVAL",
    )
    hidden = make_closed_lobby(
        db_session,
        first_format,
        owner_id=owner.id,
        start=start + timedelta(hours=4),
        queue_join_mode="CLOSED",
    )
    other_format = make_closed_lobby(
        db_session,
        second_format,
        owner_id=owner.id,
        start=start,
        queue_join_mode="AUTO",
    )
    db_session.commit()
    _, token = make_user(db_session)

    response = api.get(
        "/api/v1/matchmaking/lobby-suggestions",
        headers=bearer(token),
        params={
            "format_id": str(first_format.id),
            "starts_after": (start - timedelta(minutes=1)).isoformat(),
            "starts_before": (start + timedelta(hours=3)).isoformat(),
        },
    )

    assert response.status_code == 200, response.text
    items = response.json()
    returned = {item["id"] for item in items}
    assert returned == {str(auto.id), str(approval.id)}
    assert str(hidden.id) not in returned
    assert str(other_format.id) not in returned
    assert {item["queue_join_mode"] for item in items} == {"AUTO", "APPROVAL"}
    auto_item = next(item for item in items if item["id"] == str(auto.id))
    approval_item = next(item for item in items if item["id"] == str(approval.id))
    assert auto_item["can_auto_join"] is True
    assert approval_item["can_request_join"] is True

    ranked = api.get(
        "/api/v1/matchmaking/lobby-suggestions",
        headers=bearer(token),
        params={"format_id": str(first_format.id), "mode": "ranked"},
    )
    assert ranked.json() == []


def test_approval_request_approve_decline_and_cancel(
    api: TestClient,
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session)
    owner_id, owner_token = make_user(db_session, display_name="Dono")
    give_pass(db_session, owner_id)
    give_lobby_key(db_session, owner_id)
    lobby = create_lobby(api, owner_token, sport_format, queue_join_mode="APPROVAL")
    lobby_id = lobby["id"]
    player_id, player_token = make_user(db_session, display_name="Jogador")
    declined_id, declined_token = make_user(db_session, display_name="Recusado")
    cancelled_id, cancelled_token = make_user(db_session, display_name="Desistiu")

    request = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(player_token),
    )
    assert request.status_code == 201, request.text
    request_id = request.json()["id"]
    assert request.json()["status"] == "PENDING"

    duplicate = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(player_token),
    )
    assert duplicate.status_code == 409
    assert error_code(duplicate) == "join_request_already_pending"

    own_requests = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(player_token),
    )
    assert own_requests.status_code == 200
    assert [item["status"] for item in own_requests.json()] == ["PENDING"]

    owner_list = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(owner_token),
    )
    assert owner_list.status_code == 200
    assert len(owner_list.json()) == 1

    approved = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests/{request_id}/approve",
        headers=bearer(owner_token),
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["participant_count"] == 2
    assert {person["user_id"] for person in approved.json()["participants"]} == {
        str(owner_id),
        str(player_id),
    }

    second = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(declined_token),
    )
    assert second.status_code == 201
    declined = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests/{second.json()['id']}/decline",
        headers=bearer(owner_token),
    )
    assert declined.status_code == 200, declined.text
    assert declined.json()["status"] == "DECLINED"

    third = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(cancelled_token),
    )
    assert third.status_code == 201
    cancelled = api.delete(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests/{third.json()['id']}",
        headers=bearer(cancelled_token),
    )
    assert cancelled.status_code == 204
    stored = db_session.get(ClosedLobbyJoinRequest, UUID(third.json()["id"]))
    assert stored is not None and stored.status == "CANCELLED"
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ClosedLobbyParticipant)
            .where(ClosedLobbyParticipant.lobby_id == UUID(lobby_id))
        )
        == 2
    )


def test_approval_requires_approval_and_owner_decision(
    api: TestClient,
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session)
    owner_id, owner_token = make_user(db_session)
    give_pass(db_session, owner_id)
    give_lobby_key(db_session, owner_id)
    lobby = create_lobby(api, owner_token, sport_format, queue_join_mode="APPROVAL")
    lobby_id = lobby["id"]
    player_id, player_token = make_user(db_session)

    direct = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join",
        headers=bearer(player_token),
    )
    assert direct.status_code == 409
    assert error_code(direct) == "approval_required"

    request = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(player_token),
    )
    assert request.status_code == 201

    forbidden = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests/{request.json()['id']}/approve",
        headers=bearer(player_token),
    )
    assert forbidden.status_code == 403
    assert error_code(forbidden) == "not_lobby_owner"


def test_approval_approve_respects_capacity(api: TestClient, db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner_id, owner_token = make_user(db_session)
    give_pass(db_session, owner_id)
    give_lobby_key(db_session, owner_id)
    lobby = create_lobby(api, owner_token, sport_format, queue_join_mode="APPROVAL")
    lobby_id = lobby["id"]
    stored = db_session.get(ClosedLobby, UUID(lobby_id))
    assert stored is not None
    stored.max_players = 2
    db_session.commit()
    first_id, first_token = make_user(db_session)
    second_id, second_token = make_user(db_session)

    first = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(first_token),
    )
    second = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests",
        headers=bearer(second_token),
    )
    assert first.status_code == 201 and second.status_code == 201

    approved = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests/{first.json()['id']}/approve",
        headers=bearer(owner_token),
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "FULL"

    full = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join-requests/{second.json()['id']}/approve",
        headers=bearer(owner_token),
    )
    assert full.status_code == 409
    assert error_code(full) == "lobby_full"


def test_private_court_requires_ticket_balance_but_public_does_not(
    api: TestClient,
    db_session: Session,
) -> None:
    _, sport_format = make_format(db_session)
    owner_id, owner_token = make_user(db_session)
    give_pass(db_session, owner_id)
    give_lobby_key(db_session, owner_id)
    required = minimum_tickets_for_format(db_session, sport_format.team_size)
    give_tickets(db_session, owner_id, required)
    _, player_token = make_user(db_session)

    private_lobby = create_lobby(
        api,
        owner_token,
        sport_format,
        court_type="PRIVATE",
        queue_join_mode="AUTO",
    )
    denied = api.post(
        f"/api/v1/closed-lobbies/{private_lobby['id']}/join",
        headers=bearer(player_token),
    )
    assert denied.status_code == 409
    assert error_code(denied) == "insufficient_tickets"
    assert denied.json()["detail"]["required"] == required

    public_owner, public_owner_token = make_user(db_session)
    give_lobby_key(db_session, public_owner)
    public_lobby = create_lobby(
        api,
        public_owner_token,
        sport_format,
        court_type="PUBLIC",
        queue_join_mode="AUTO",
        scheduled_start_at=(NOW + timedelta(days=2)).isoformat(),
    )
    allowed = api.post(
        f"/api/v1/closed-lobbies/{public_lobby['id']}/join",
        headers=bearer(player_token),
    )
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["participant_count"] == 2


def test_join_rejects_duplicate_and_full(api: TestClient, db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner_id, token = make_user(db_session)
    give_pass(db_session, owner_id)
    give_lobby_key(db_session, owner_id)
    lobby = create_lobby(api, token, sport_format, queue_join_mode="AUTO")
    lobby_id = lobby["id"]
    _, player_token = make_user(db_session)

    first = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join",
        headers=bearer(player_token),
    )
    assert first.status_code == 200

    duplicate = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join",
        headers=bearer(player_token),
    )
    assert duplicate.status_code == 409
    assert error_code(duplicate) == "already_joined"

    stored = db_session.get(ClosedLobby, UUID(lobby_id))
    assert stored is not None
    stored.max_players = 2
    db_session.commit()
    _, extra_token = make_user(db_session)
    full = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join",
        headers=bearer(extra_token),
    )
    assert full.status_code == 409
    assert error_code(full) == "lobby_full"


def test_only_owner_changes_mode_and_only_while_open(api: TestClient, db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner_id, owner_token = make_user(db_session)
    give_pass(db_session, owner_id)
    give_lobby_key(db_session, owner_id)
    lobby = create_lobby(api, owner_token, sport_format)
    lobby_id = lobby["id"]
    _, outsider_token = make_user(db_session)

    forbidden = api.patch(
        f"/api/v1/closed-lobbies/{lobby_id}",
        headers=bearer(outsider_token),
        json={"queue_join_mode": "AUTO"},
    )
    assert forbidden.status_code == 403
    assert error_code(forbidden) == "not_lobby_owner"

    changed = api.patch(
        f"/api/v1/closed-lobbies/{lobby_id}",
        headers=bearer(owner_token),
        json={"queue_join_mode": "AUTO"},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["queue_join_mode"] == "AUTO"

    stored = db_session.get(ClosedLobby, UUID(lobby_id))
    assert stored is not None
    stored.status = "CONFIRMED"
    db_session.commit()
    locked = api.patch(
        f"/api/v1/closed-lobbies/{lobby_id}",
        headers=bearer(owner_token),
        json={"queue_join_mode": "APPROVAL"},
    )
    assert locked.status_code == 409
    assert error_code(locked) == "lobby_not_open"


def test_closed_mode_never_auto_joins_queue(db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=owner.id,
        queue_join_mode="CLOSED",
    )
    entries = enqueue_players(db_session, sport_format, 9)
    db_session.commit()

    MatchmakingService(db_session).run_once(RUN_NOW)

    db_session.refresh(lobby)
    assert lobby.status == "OPEN"
    for entry in entries:
        db_session.refresh(entry)
        assert entry.closed_lobby_id is None


def test_approval_is_not_filled_by_matchmaking(db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=owner.id,
        queue_join_mode="APPROVAL",
    )
    entries = enqueue_players(db_session, sport_format, 9)
    db_session.commit()

    MatchmakingService(db_session).run_once(RUN_NOW)

    db_session.refresh(lobby)
    assert lobby.status == "OPEN"
    for entry in entries:
        db_session.refresh(entry)
        assert entry.closed_lobby_id is None


def test_matchmaking_skips_private_lobby_without_balance(db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=owner.id,
        court_type="PRIVATE",
    )
    entries = enqueue_players(db_session, sport_format, 9)
    db_session.commit()

    MatchmakingService(db_session).run_once(RUN_NOW)

    db_session.refresh(lobby)
    assert lobby.status == "OPEN"
    for entry in entries:
        db_session.refresh(entry)
        assert entry.closed_lobby_id is None


def test_matchmaking_skips_court_preference_conflict(db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner = User(status="active")
    db_session.add(owner)
    db_session.flush()
    lobby = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=owner.id,
        court_type="PUBLIC",
    )
    entries = enqueue_players(db_session, sport_format, 9, court="PRIVATE_ONLY")
    db_session.commit()

    MatchmakingService(db_session).run_once(RUN_NOW)

    db_session.refresh(lobby)
    assert lobby.status == "OPEN"
    for entry in entries:
        db_session.refresh(entry)
        assert entry.closed_lobby_id is None
