"""Enquete de categoria do lobby fechado (ADR 0056, Fase 2A)."""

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
from app.modules.bookings.models import Booking
from app.modules.catalog_v2.models import CatalogV2SeasonPass
from app.modules.catalog_v2.seed import get_active_product, seed_catalog_v2
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyPoll,
    ClosedLobbyPollEligible,
    ClosedLobbyPollOption,
    ClosedLobbyPollVote,
)
from app.modules.identity.models import User
from app.modules.identity.sessions import SessionService
from app.modules.profile.models import SportFormat, UserProfile
from app.modules.ratings.models import RatingEvent
from app.modules.tickets.models import TicketLedgerEntry, TicketLot
from tests.helpers_results import make_format

NOW = datetime.now(UTC)
PUBLIC = "PUBLIC"
CHEAPEST = "economica_dia"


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
) -> tuple[UUID, str, SportFormat]:
    _, sport_format = make_format(session, team_size=team_size)
    owner_id, token = make_user(session, display_name="Dono")
    give_pass(session, owner_id)
    return owner_id, token, sport_format


def create_lobby(api: TestClient, token: str, sport_format: SportFormat) -> dict[str, object]:
    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "level": "intermediate",
            "scheduled_start_at": (NOW + timedelta(days=1)).isoformat(),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def join(api: TestClient, token: str, lobby_id: object) -> None:
    response = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/join",
        headers=bearer(token),
    )
    assert response.status_code == 200, response.text


def add_member(api: TestClient, session: Session, lobby_id: object) -> str:
    """Entra um segundo participante para satisfazer o piso da ADR 0056."""

    _, token = make_user(session)
    join(api, token, lobby_id)
    return token


def open_poll(api: TestClient, token: str, lobby_id: object) -> dict[str, object]:
    response = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll",
        headers=bearer(token),
    )
    assert response.status_code == 201, response.text
    return response.json()


def vote(
    api: TestClient,
    token: str,
    lobby_id: object,
    *,
    category: str = PUBLIC,
    who_decides: str = "SYSTEM",
) -> Response:
    return api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll/vote",
        headers=bearer(token),
        json={"category": category, "who_decides": who_decides},
    )


def execute(api: TestClient, token: str, lobby_id: object) -> Response:
    return api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll/execute",
        headers=bearer(token),
    )


def close_window(session: Session, lobby_id: object) -> None:
    """Simula o fim da janela no relógio do servidor."""

    poll = session.scalars(
        select(ClosedLobbyPoll)
        .where(ClosedLobbyPoll.lobby_id == UUID(str(lobby_id)))
        .order_by(ClosedLobbyPoll.opened_at.desc())
    ).first()
    assert poll is not None
    poll.closes_at = datetime.now(UTC) - timedelta(seconds=1)
    poll.opened_at = poll.closes_at - timedelta(minutes=10)
    session.commit()


def error_code(response: Response) -> str:
    return str(response.json()["detail"]["code"])


def poll_row(session: Session, lobby_id: object) -> ClosedLobbyPoll:
    poll = session.scalars(
        select(ClosedLobbyPoll)
        .where(ClosedLobbyPoll.lobby_id == UUID(str(lobby_id)))
        .order_by(ClosedLobbyPoll.opened_at.desc())
    ).first()
    assert poll is not None
    return poll


def test_owner_opens_poll_with_fixed_window_and_frozen_ballot(
    api: TestClient, db_session: Session
) -> None:
    owner_id, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])

    body = open_poll(api, token, lobby["id"])

    assert body["status"] == "OPEN"
    assert body["duration_minutes"] == 10
    assert body["opened_by"] == str(owner_id)
    opens = datetime.fromisoformat(str(body["opened_at"]))
    closes = datetime.fromisoformat(str(body["closes_at"]))
    assert closes - opens == timedelta(minutes=10)
    codes = [option["code"] for option in body["options"]]
    assert codes[0] == PUBLIC
    assert CHEAPEST in codes
    public = body["options"][0]
    assert public["tickets_per_seat"] == 0
    assert public["is_public"] is True
    assert public["is_eligible"] is True
    cheapest = next(option for option in body["options"] if option["code"] == CHEAPEST)
    assert cheapest["tickets_per_seat"] == 5
    assert cheapest["is_eligible"] is False
    assert body["quorum"] == {
        "eligible_participants": 2,
        "category_eligible": 2,
        "category_quorum": 1,
        "who_decides_quorum": 1,
        "category_votes": 0,
        "who_decides_votes": 0,
        "quorum_met": False,
    }
    assert body["viewer"]["is_owner"] is True
    assert body["viewer"]["can_vote"] is True
    assert body["votes"] == []
    assert body["result"] is None
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPollOption)) == 7
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPollEligible)) == 2


def test_open_poll_requires_owner(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    _, member_token = make_user(db_session)
    join(api, member_token, lobby["id"])

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(member_token),
    )

    assert response.status_code == 403
    assert error_code(response) == "not_lobby_owner"


def test_open_poll_requires_two_active_participants(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)

    denied = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(token),
    )

    assert denied.status_code == 409
    assert error_code(denied) == "poll_needs_participants"
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPoll)) == 0

    add_member(api, db_session, lobby["id"])
    accepted = open_poll(api, token, lobby["id"])

    assert accepted["quorum"]["eligible_participants"] == 2


def test_one_active_poll_per_lobby(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(token),
    )

    assert response.status_code == 409
    assert error_code(response) == "poll_already_active"
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPoll)) == 1


def test_cancelled_lobby_does_not_open_poll(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    api.post(f"/api/v1/closed-lobbies/{lobby['id']}/cancel", headers=bearer(token))

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(token),
    )

    assert response.status_code == 409
    assert error_code(response) == "lobby_cancelled"


def test_non_participant_cannot_read_or_vote(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])
    _, stranger_token = make_user(db_session)

    read = api.get(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(stranger_token),
    )
    voted = vote(api, stranger_token, lobby["id"])

    assert read.status_code == 404
    assert error_code(read) == "not_member"
    assert voted.status_code == 404
    assert error_code(voted) == "not_member"
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPollVote)) == 0


def test_vote_on_private_category_requires_balance(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    _, member_token = make_user(db_session)
    join(api, member_token, lobby["id"])
    open_poll(api, owner_token, lobby["id"])

    denied = vote(api, member_token, lobby["id"], category=CHEAPEST)
    public = vote(api, member_token, lobby["id"], category=PUBLIC)

    assert denied.status_code == 409
    assert denied.json()["detail"] == {
        "code": "insufficient_tickets",
        "required": 5,
        "available": 0,
        "missing": 5,
    }
    assert public.status_code == 200, public.text
    assert public.json()["votes"][0]["category"] == PUBLIC
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPollVote)) == 1


def test_vote_on_public_never_consumes_tickets_or_creates_booking(
    api: TestClient, db_session: Session
) -> None:
    owner_id, owner_token, sport_format = context(db_session)
    give_tickets(db_session, owner_id, 5)
    lobby = create_lobby(api, owner_token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, owner_token, lobby["id"])

    response = vote(api, owner_token, lobby["id"], category=PUBLIC)

    assert response.status_code == 200, response.text
    lots = db_session.scalars(select(TicketLot).where(TicketLot.user_id == owner_id)).all()
    assert sum(lot.remaining for lot in lots) == 5
    assert db_session.scalar(select(func.count()).select_from(TicketLedgerEntry)) == 0
    assert db_session.scalar(select(func.count()).select_from(Booking)) == 0
    assert db_session.scalar(select(func.count()).select_from(RatingEvent)) == 0


def test_invalid_category_is_refused(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])

    response = vote(api, token, lobby["id"], category="nao_existe")

    assert response.status_code == 422
    assert error_code(response) == "invalid_poll_category"


def test_vote_after_window_is_refused(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])
    close_window(db_session, lobby["id"])

    response = vote(api, token, lobby["id"], category=PUBLIC)

    assert response.status_code == 409
    assert error_code(response) == "poll_window_closed"


def test_execute_before_window_end_is_refused(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])

    response = execute(api, token, lobby["id"])

    assert response.status_code == 409
    assert error_code(response) == "poll_window_open"
    assert poll_row(db_session, lobby["id"]).status == "OPEN"


def test_member_executes_after_window_and_repeat_is_idempotent(
    api: TestClient, db_session: Session
) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_id, member_token = make_user(db_session)
    join(api, member_token, lobby["id"])
    open_poll(api, owner_token, lobby["id"])

    early = execute(api, member_token, lobby["id"])
    assert early.status_code == 409
    assert error_code(early) == "poll_window_open"

    close_window(db_session, lobby["id"])
    first = execute(api, member_token, lobby["id"])
    repeated = execute(api, member_token, lobby["id"])

    assert first.status_code == 200, first.text
    assert repeated.status_code == 200, repeated.text
    assert first.json()["result"] == repeated.json()["result"]
    assert first.json()["result"]["executed_at"] == repeated.json()["result"]["executed_at"]
    row = poll_row(db_session, lobby["id"])
    assert row.status == "EXECUTED"
    assert row.executed_by == member_id


def test_no_quorum_keeps_state_without_decision(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    for _ in range(2):
        _, member_token = make_user(db_session)
        join(api, member_token, lobby["id"])
    open_poll(api, owner_token, lobby["id"])
    assert vote(api, owner_token, lobby["id"], category=PUBLIC).status_code == 200
    close_window(db_session, lobby["id"])

    response = execute(api, owner_token, lobby["id"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "EXECUTED"
    assert body["result"]["decision"] == "NO_QUORUM"
    assert body["result"]["category"] is None
    assert body["result"]["who_decides"] is None
    assert body["result"]["reason"] == "no_quorum"
    assert body["quorum"]["quorum_met"] is False
    assert body["quorum"]["category_quorum"] == 2
    assert body["quorum"]["category_votes"] == 1
    stored_lobby = db_session.get(ClosedLobby, UUID(str(lobby["id"])))
    assert stored_lobby is not None
    assert stored_lobby.status == "OPEN"


def test_strict_majority_decides_and_freezes_audit(api: TestClient, db_session: Session) -> None:
    owner_id, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_ids: list[tuple[UUID, str]] = []
    for _ in range(2):
        member_id, member_token = make_user(db_session)
        join(api, member_token, lobby["id"])
        member_ids.append((member_id, member_token))
    open_poll(api, owner_token, lobby["id"])
    first = vote(api, owner_token, lobby["id"], category=PUBLIC, who_decides="USERS")
    second = vote(api, member_ids[0][1], lobby["id"], category=PUBLIC, who_decides="USERS")
    assert first.status_code == 200
    assert second.status_code == 200
    close_window(db_session, lobby["id"])

    response = execute(api, owner_token, lobby["id"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["result"]["decision"] == "DECIDED"
    assert body["result"]["category"] == PUBLIC
    assert body["result"]["who_decides"] == "USERS"
    assert body["result"]["reason"] is None
    assert body["quorum"]["quorum_met"] is True
    assert body["quorum"]["category_votes"] == 2
    assert [item for item in body["result"]["category_tally"] if item["code"] == PUBLIC] == [
        {"code": PUBLIC, "votes": 2}
    ]
    assert body["result"]["who_decides_tally"] == [
        {"code": "SYSTEM", "votes": 0},
        {"code": "USERS", "votes": 2},
    ]

    row = poll_row(db_session, lobby["id"])
    assert row.status == "EXECUTED"
    assert row.executed_by == owner_id
    assert row.decision == "DECIDED"
    assert row.winning_category == PUBLIC
    assert row.winning_who_decides == "USERS"
    assert row.category_votes == 2
    assert row.category_tally == {PUBLIC: 2}
    assert row.who_decides_tally == {"USERS": 2}


def test_category_tie_is_no_majority(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    tokens = [owner_token]
    for _ in range(3):
        member_id, member_token = make_user(db_session)
        give_tickets(db_session, member_id, 5)
        join(api, member_token, lobby["id"])
        tokens.append(member_token)
    open_poll(api, owner_token, lobby["id"])
    assert vote(api, tokens[0], lobby["id"], category=PUBLIC).status_code == 200
    assert vote(api, tokens[1], lobby["id"], category=PUBLIC).status_code == 200
    assert vote(api, tokens[2], lobby["id"], category=CHEAPEST).status_code == 200
    assert vote(api, tokens[3], lobby["id"], category=CHEAPEST).status_code == 200
    close_window(db_session, lobby["id"])

    response = execute(api, owner_token, lobby["id"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["result"]["decision"] == "NO_MAJORITY"
    assert body["result"]["category"] is None
    assert body["result"]["reason"] == "no_category_majority"
    assert body["quorum"]["quorum_met"] is True
    stored_lobby = db_session.get(ClosedLobby, UUID(str(lobby["id"])))
    assert stored_lobby is not None
    assert stored_lobby.status == "OPEN"


def test_who_decides_tie_resolves_to_system(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    tokens = [owner_token]
    for _ in range(3):
        _, member_token = make_user(db_session)
        join(api, member_token, lobby["id"])
        tokens.append(member_token)
    open_poll(api, owner_token, lobby["id"])
    choices = ["SYSTEM", "SYSTEM", "USERS", "USERS"]
    for token, choice in zip(tokens, choices, strict=True):
        assert vote(api, token, lobby["id"], category=PUBLIC, who_decides=choice).status_code == 200
    close_window(db_session, lobby["id"])

    body = execute(api, owner_token, lobby["id"]).json()

    assert body["result"]["decision"] == "DECIDED"
    assert body["result"]["who_decides"] == "SYSTEM"
    assert body["result"]["who_decides_tally"] == [
        {"code": "SYSTEM", "votes": 2},
        {"code": "USERS", "votes": 2},
    ]


def test_duplicate_vote_replaces_and_is_idempotent(api: TestClient, db_session: Session) -> None:
    owner_id, token, sport_format = context(db_session)
    give_tickets(db_session, owner_id, 5)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])

    first = vote(api, token, lobby["id"], category=PUBLIC, who_decides="SYSTEM")
    repeated = vote(api, token, lobby["id"], category=PUBLIC, who_decides="SYSTEM")
    replaced = vote(api, token, lobby["id"], category=CHEAPEST, who_decides="USERS")

    assert first.status_code == 200
    assert repeated.status_code == 200
    assert replaced.status_code == 200, replaced.text
    votes = db_session.scalars(
        select(ClosedLobbyPollVote).where(
            ClosedLobbyPollVote.poll_id == poll_row(db_session, lobby["id"]).id
        )
    ).all()
    assert len(votes) == 1
    assert votes[0].category_code == CHEAPEST
    assert votes[0].who_decides == "USERS"
    assert len(replaced.json()["votes"]) == 1


def test_execute_is_idempotent(api: TestClient, db_session: Session) -> None:
    _, token, sport_format = context(db_session)
    lobby = create_lobby(api, token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, token, lobby["id"])
    assert vote(api, token, lobby["id"], category=PUBLIC).status_code == 200
    close_window(db_session, lobby["id"])

    first = execute(api, token, lobby["id"])
    second = execute(api, token, lobby["id"])

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["result"] == second.json()["result"]
    assert first.json()["result"]["executed_at"] == second.json()["result"]["executed_at"]
    assert db_session.scalar(select(func.count()).select_from(ClosedLobbyPoll)) == 1


def test_join_after_open_cannot_vote(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    add_member(api, db_session, lobby["id"])
    open_poll(api, owner_token, lobby["id"])
    _, late_token = make_user(db_session)
    join(api, late_token, lobby["id"])

    state = api.get(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(late_token),
    )
    denied = vote(api, late_token, lobby["id"], category=PUBLIC)

    assert state.status_code == 200
    assert state.json()["viewer"]["can_vote"] is False
    assert state.json()["votes"] == []
    assert denied.status_code == 403
    assert error_code(denied) == "poll_not_eligible"


def test_poll_view_does_not_leak_other_balances(api: TestClient, db_session: Session) -> None:
    _, owner_token, sport_format = context(db_session)
    lobby = create_lobby(api, owner_token, sport_format)
    member_id, member_token = make_user(db_session, display_name="Membro")
    give_tickets(db_session, member_id, 9)
    join(api, member_token, lobby["id"])
    open_poll(api, owner_token, lobby["id"])
    assert vote(api, member_token, lobby["id"], category=CHEAPEST).status_code == 200

    response = api.get(
        f"/api/v1/closed-lobbies/{lobby['id']}/poll",
        headers=bearer(owner_token),
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["viewer"]["tickets_balance"] == 0
    vote_view = body["votes"][0]
    assert set(vote_view) == {
        "user_id",
        "display_name",
        "tag",
        "avatar_url",
        "category",
        "who_decides",
        "voted_at",
    }
    assert vote_view["display_name"] == "Membro"
    assert "mmr" not in response.text.lower()
    assert "email" not in response.text.lower()
    assert "phone" not in response.text.lower()
