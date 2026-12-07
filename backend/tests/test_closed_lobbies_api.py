"""Contrato do lobby fechado (ADR 0081, Fase 1)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_TOKEN_HASH_SECRET
from app.infrastructure.database.dependency import get_session
from app.modules.avatar.models import UserAvatar
from app.modules.catalog_v2.models import CatalogV2SeasonPass, CatalogV2Subscription
from app.modules.catalog_v2.seed import get_active_product, seed_catalog_v2
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyParticipant
from app.modules.closed_lobbies.service import minimum_tickets_for_format
from app.modules.identity.models import User
from app.modules.identity.sessions import SessionService
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.profile.models import SportFormat, UserProfile
from app.modules.tickets.models import TicketLot
from tests.helpers_results import make_format

NOW = datetime.now(UTC)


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


def give_pass(session: Session, user_id: UUID, *, days: int = 80) -> None:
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
            ends_at=NOW + timedelta(days=days),
            tickets_granted=6,
        )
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


def context(
    session: Session,
    *,
    team_size: int = 5,
    sport_slug: str = "futebol",
) -> tuple[UUID, str, SportFormat]:
    """Owner com passe, token e formato pronto para criar o lobby."""

    sport, sport_format = make_format(session, sport_slug=sport_slug, team_size=team_size)
    owner_id, token = make_user(session, display_name="Dono")
    give_pass(session, owner_id)
    assert sport.id == sport_format.sport_id
    return owner_id, token, sport_format


def create_body(sport_format: SportFormat, **overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "format_id": str(sport_format.id),
        "court_type": "PUBLIC",
        "payment_split": "OWNER_100",
        "level": "intermediate",
        "scheduled_start_at": (NOW + timedelta(days=1)).isoformat(),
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


def test_create_closed_lobby_is_free_without_pass(api: TestClient, db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    _, token = make_user(db_session)

    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json=create_body(sport_format),
    )

    assert response.status_code == 201, response.text
    assert response.json()["queue_join_mode"] == "CLOSED"
    assert db_session.scalar(select(func.count()).select_from(ClosedLobby)) == 1


def test_expired_pass_does_not_block_closed_lobby(api: TestClient, db_session: Session) -> None:
    _, sport_format = make_format(db_session)
    owner_id, token = make_user(db_session)
    seed_catalog_v2(db_session)
    product = get_active_product(db_session, "passe_temporada")
    assert product is not None
    db_session.add(
        CatalogV2SeasonPass(
            user_id=owner_id,
            product_id=product.id,
            amount_cents=4_249,
            payment_method="pix",
            installments=1,
            catalog_version=2,
            status="active",
            starts_at=NOW - timedelta(days=10),
            ends_at=NOW - timedelta(days=1),
            tickets_granted=6,
        )
    )
    db_session.commit()

    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json=create_body(sport_format),
    )

    assert response.status_code == 201, response.text
    assert response.json()["queue_join_mode"] == "CLOSED"


def test_active_subscription_does_not_block_closed_lobby(
    api: TestClient, db_session: Session
) -> None:
    _, sport_format = make_format(db_session)
    owner_id, token = make_user(db_session)
    seed_catalog_v2(db_session)
    product = get_active_product(db_session, "assinatura_mensal_20")
    assert product is not None
    db_session.add(
        CatalogV2Subscription(
            user_id=owner_id,
            product_id=product.id,
            plan_code=product.code,
            tickets_per_month=20,
            amount_cents=6_800,
            payment_method="pix",
            installments=1,
            catalog_version=2,
            status="active",
            starts_at=NOW - timedelta(days=1),
            ends_at=NOW + timedelta(days=20),
        )
    )
    db_session.commit()

    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json=create_body(sport_format),
    )

    assert response.status_code == 201, response.text
    assert response.json()["queue_join_mode"] == "CLOSED"


def test_get_unknown_lobby_returns_404(api: TestClient, db_session: Session) -> None:
    _, token = make_user(db_session)

    response = api.get(
        "/api/v1/closed-lobbies/00000000-0000-4000-8000-000000000000",
        headers=bearer(token),
    )

    assert response.status_code == 404
    assert error_code(response) == "closed_lobby_not_found"


def test_create_owner_and_format_contract(api: TestClient, db_session: Session) -> None:
    owner_id, token, sport_format = context(db_session)
    db_session.add(
        UserAvatar(
            user_id=owner_id,
            source="upload",
            storage_key="avatar-owner",
            content_type="image/jpeg",
            size_bytes=10,
            width=10,
            height=10,
        )
    )
    db_session.commit()

    body = create_lobby(api, token, sport_format)

    assert body["type"] == "closed"
    assert body["status"] == "OPEN"
    assert body["court_type"] == "PUBLIC"
    assert body["payment_split"] == "OWNER_100"
    assert body["level"] == "intermediate"
    assert body["min_players"] == 2
    assert body["max_players"] == 10
    assert body["participant_count"] == 1
    assert body["spots_left"] == 9
    assert body["tickets_required_min"] is None
    assert body["viewer"] == {"is_owner": True, "is_member": True}
    assert body["participants"][0]["user_id"] == str(owner_id)
    assert body["participants"][0]["tag"].startswith("#")
    assert body["participants"][0]["display_name"] == "Dono"
    assert body["participants"][0]["avatar_url"] == (f"/api/v1/users/{owner_id}/avatar/content")
    assert body["sport"]["slug"] == "futebol"
    assert body["format"]["team_size"] == 5
    assert body["format"]["total_participants"] == 10


def test_private_lobby_requires_owner_ticket_balance(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)

    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json=create_body(sport_format, court_type="PRIVATE"),
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {
        "code": "insufficient_tickets",
        "required": 5,
        "available": 0,
        "missing": 5,
    }
    assert db_session.scalar(select(func.count()).select_from(ClosedLobby)) == 0
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyParticipant)) == 0


def test_private_lobby_with_balance_creates_without_consuming(
    api: TestClient, db_session: Session
) -> None:
    owner_id, token, sport_format = context(db_session)
    give_tickets(db_session, owner_id, 5)

    body = create_lobby(api, token, sport_format, court_type="PRIVATE")

    assert body["court_type"] == "PRIVATE"
    lots = db_session.scalars(select(TicketLot).where(TicketLot.user_id == owner_id)).all()
    assert sum(lot.remaining for lot in lots) == 5


def test_public_lobby_without_balance_creates_and_keeps_balance(
    api: TestClient, db_session: Session
) -> None:
    owner_id, token, sport_format = context(db_session)

    body = create_lobby(api, token, sport_format, court_type="PUBLIC")

    assert body["court_type"] == "PUBLIC"
    lots = db_session.scalars(select(TicketLot).where(TicketLot.user_id == owner_id)).all()
    assert sum(lot.remaining for lot in lots) == 0


def test_closed_lobby_never_enters_matchmaking(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    create_lobby(api, token, sport_format)

    assert db_session.scalar(select(func.count()).select_from(Lobby)) == 0
    assert db_session.scalar(select(func.count()).select_from(QueueEntry)) == 0


def test_minimum_tickets_follows_2d_table(db_session: Session) -> None:
    assert minimum_tickets_for_format(db_session, 5) == 5
    assert minimum_tickets_for_format(db_session, 6) == 4
    assert minimum_tickets_for_format(db_session, 3) == 8


def test_free_tier_joins_and_join_does_not_consume(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_id, member_token = make_user(db_session)
    give_tickets(db_session, member_id, 5)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["participant_count"] == 2
    assert body["viewer"] == {"is_owner": False, "is_member": True}
    assert body["tickets_balance"] == 5
    lots = db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).all()
    assert sum(lot.remaining for lot in lots) == 5


def test_join_without_minimum_returns_missing(api: TestClient, db_session: Session) -> None:
    owner_id, owner_token, sport_format = context(db_session)
    give_tickets(db_session, owner_id, 5)
    lobby = create_lobby(api, owner_token, sport_format, court_type="PRIVATE")
    member_id, member_token = make_user(db_session)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {
        "code": "insufficient_tickets",
        "required": 5,
        "available": 0,
        "missing": 5,
    }
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ClosedLobbyParticipant)
            .where(ClosedLobbyParticipant.user_id == member_id)
        )
        == 0
    )


def test_public_lobby_join_needs_no_tickets(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_id, member_token = make_user(db_session)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["participant_count"] == 2
    assert body["tickets_balance"] == 0
    lots = db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).all()
    assert list(lots) == []


def test_private_join_with_balance_succeeds(api: TestClient, db_session: Session) -> None:
    owner_id, owner_token, sport_format = context(db_session)
    give_tickets(db_session, owner_id, 5)
    lobby = create_lobby(api, owner_token, sport_format, court_type="PRIVATE")
    member_id, member_token = make_user(db_session)
    give_tickets(db_session, member_id, 5)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["participant_count"] == 2
    assert body["tickets_required_min"] == 5
    lots = db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).all()
    assert sum(lot.remaining for lot in lots) == 5


def test_tickets_required_min_is_exposed_only_for_private_court(
    api: TestClient, db_session: Session
) -> None:
    owner_id, token, five = context(db_session)
    _, six = make_format(db_session, sport_slug="volei", team_size=6)
    give_tickets(db_session, owner_id, 5)
    second_owner, second_token = make_user(db_session)
    give_tickets(db_session, second_owner, 5)
    public = create_lobby(api, token, five)
    private = create_lobby(
        api,
        second_token,
        six,
        court_type="PRIVATE",
        scheduled_start_at=(NOW + timedelta(days=2)).isoformat(),
    )

    public_detail = api.get(f"/api/v1/closed-lobbies/{public['id']}", headers=bearer(token))
    private_detail = api.get(f"/api/v1/closed-lobbies/{private['id']}", headers=bearer(token))

    assert public_detail.status_code == 200
    assert private_detail.status_code == 200
    assert public_detail.json()["tickets_required_min"] is None
    assert private_detail.json()["tickets_required_min"] == 4


def test_six_a_side_needs_four_tickets(api: TestClient, db_session: Session) -> None:
    owner_id, owner_token, sport_format = context(db_session, team_size=6)
    give_tickets(db_session, owner_id, 4)
    lobby = create_lobby(api, owner_token, sport_format, court_type="PRIVATE")

    poor_id, poor_token = make_user(db_session)
    give_tickets(db_session, poor_id, 3)
    denied = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(poor_token),
    )
    assert denied.status_code == 409
    assert denied.json()["detail"]["required"] == 4

    rich_id, rich_token = make_user(db_session)
    give_tickets(db_session, rich_id, 4)
    accepted = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(rich_token),
    )
    assert accepted.status_code == 200, accepted.text


def test_capacity_marks_full_and_refuses_next(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session, team_size=3)
    lobby = create_lobby(api, owner_token, sport_format)
    assert lobby["max_players"] == 6

    tokens: list[str] = []
    for _ in range(5):
        user_id, token = make_user(db_session)
        give_tickets(db_session, user_id, 8)
        tokens.append(token)

    for index, token in enumerate(tokens):
        response = api.post(
            f"/api/v1/closed-lobbies/{lobby['id']}/join",
            headers=bearer(token),
        )
        assert response.status_code == 200, response.text
        if index == len(tokens) - 1:
            assert response.json()["status"] == "FULL"
            assert response.json()["spots_left"] == 0

    late_id, late_token = make_user(db_session)
    give_tickets(db_session, late_id, 8)
    refused = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(late_token),
    )
    assert refused.status_code == 409
    assert error_code(refused) == "lobby_full"


def test_duplicate_join_is_rejected_without_duplicating(
    api: TestClient, db_session: Session
) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_id, member_token = make_user(db_session)
    give_tickets(db_session, member_id, 5)

    first = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )
    assert first.status_code == 200
    second = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )

    assert second.status_code == 409
    assert error_code(second) == "already_joined"
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ClosedLobbyParticipant)
            .where(
                ClosedLobbyParticipant.lobby_id == UUID(str(lobby["id"])),
                ClosedLobbyParticipant.user_id == member_id,
            )
        )
        == 1
    )


def test_member_leaves_and_owner_cannot_leave(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_id, member_token = make_user(db_session)
    give_tickets(db_session, member_id, 5)
    api.post(f"/api/v1/closed-lobbies/{lobby['id']}/join", headers=bearer(member_token))

    left = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/leave",
        headers=bearer(member_token),
    )
    assert left.status_code == 200, left.text
    assert left.json()["participant_count"] == 1
    assert left.json()["viewer"] == {"is_owner": False, "is_member": False}

    owner_leave = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/leave",
        headers=bearer(owner_token),
    )
    assert owner_leave.status_code == 409
    assert error_code(owner_leave) == "owner_cannot_leave"


def test_leave_when_not_member(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    _, stranger_token = make_user(db_session)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/leave",
        headers=bearer(stranger_token),
    )

    assert response.status_code == 404
    assert error_code(response) == "not_member"


def test_only_owner_cancels_and_cancel_is_idempotent(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    _, stranger_token = make_user(db_session)

    denied = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/cancel",
        headers=bearer(stranger_token),
    )
    assert denied.status_code == 403
    assert error_code(denied) == "not_lobby_owner"

    cancelled = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/cancel",
        headers=bearer(owner_token),
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"

    again = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/cancel",
        headers=bearer(owner_token),
    )
    assert again.status_code == 200
    assert again.json()["status"] == "CANCELLED"


def test_join_cancelled_lobby_is_refused(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    api.post(f"/api/v1/closed-lobbies/{lobby['id']}/cancel", headers=bearer(owner_token))
    member_id, member_token = make_user(db_session)
    give_tickets(db_session, member_id, 5)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )

    assert response.status_code == 409
    assert error_code(response) == "lobby_cancelled"


def test_create_rejects_past_start(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)

    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json=create_body(sport_format, scheduled_start_at=(NOW - timedelta(hours=1)).isoformat()),
    )

    assert response.status_code == 422
    assert error_code(response) == "invalid_start_time"


def test_list_filters_and_excludes_cancelled(api: TestClient, db_session: Session) -> None:
    owner_id, token, five = context(db_session)
    give_tickets(db_session, owner_id, 8)
    _, six = make_format(db_session, sport_slug="volei", team_size=6)
    _, three = make_format(db_session, sport_slug="futevolei", team_size=3)

    second_owner, second_token = make_user(db_session)
    give_tickets(db_session, second_owner, 8)
    third_owner, third_token = make_user(db_session)
    public_five = create_lobby(api, token, five)
    private_six = create_lobby(
        api,
        second_token,
        six,
        court_type="PRIVATE",
        level="advanced",
        scheduled_start_at=(NOW + timedelta(days=2)).isoformat(),
    )
    cancelled = create_lobby(api, third_token, three)
    api.post(
        f"/api/v1/closed-lobbies/{cancelled['id']}/cancel",
        headers=bearer(third_token),
    )

    everything = api.get("/api/v1/closed-lobbies", headers=bearer(token))
    assert everything.status_code == 200
    ids = {item["id"] for item in everything.json()["items"]}
    assert public_five["id"] in ids
    assert private_six["id"] in ids
    assert cancelled["id"] not in ids
    assert everything.json()["total"] == 2

    by_court = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={"court_type": "PRIVATE"},
    )
    assert [item["id"] for item in by_court.json()["items"]] == [private_six["id"]]

    by_level = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={"level": "advanced"},
    )
    assert [item["id"] for item in by_level.json()["items"]] == [private_six["id"]]

    by_format = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={"format_id": str(three.id)},
    )
    assert by_format.json()["items"] == []

    by_sport = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={"sport_id": str(five.sport_id)},
    )
    assert by_sport.json()["total"] == 1

    by_window = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={
            "starts_after": (NOW + timedelta(hours=12)).isoformat(),
            "starts_before": (NOW + timedelta(days=1, hours=12)).isoformat(),
        },
    )
    assert [item["id"] for item in by_window.json()["items"]] == [public_five["id"]]

    first_page = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={"limit": 1, "offset": 0},
    ).json()
    second_page = api.get(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        params={"limit": 1, "offset": 1},
    ).json()
    assert first_page["total"] == 2
    assert len(first_page["items"]) == 1
    assert len(second_page["items"]) == 1
    assert first_page["items"][0]["id"] != second_page["items"][0]["id"]


def test_detail_and_list_do_not_leak_private_data(api: TestClient, db_session: Session) -> None:
    owner_id, token, sport_format = context(db_session)
    secret_email = "segredo-nao-vaza@example.com"
    secret_phone_hash = "a" * 64
    user = db_session.get(User, owner_id)
    assert user is not None
    user.email = secret_email
    db_session.add(
        TicketLot(
            user_id=owner_id,
            source="free_level",
            original_amount=5,
            remaining=5,
        )
    )
    db_session.commit()
    lobby = create_lobby(api, token, sport_format)

    detail = api.get(f"/api/v1/closed-lobbies/{lobby['id']}", headers=bearer(token))
    listing = api.get("/api/v1/closed-lobbies", headers=bearer(token))

    assert detail.status_code == 200
    assert listing.status_code == 200
    assert secret_email not in detail.text
    assert secret_email not in listing.text
    assert secret_phone_hash not in detail.text
    assert secret_phone_hash not in listing.text
    assert "cpf" not in detail.text.lower()
    assert "email" not in detail.text.lower()
    assert "phone" not in detail.text.lower()
    assert "mmr" not in detail.text.lower()
    assert set(detail.json()["participants"][0]) == {
        "user_id",
        "display_name",
        "tag",
        "avatar_url",
    }
    assert "owner_id" not in detail.json()
    assert "owner_id" not in listing.json()["items"][0]


def test_requires_authentication(api: TestClient, db_session: Session) -> None:
    _, _, sport_format = context(db_session)

    response = api.get("/api/v1/closed-lobbies")

    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "invalid_token"
    assert sport_format.id is not None
