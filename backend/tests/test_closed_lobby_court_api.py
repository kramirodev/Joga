"""Escolha e reserva da quadra do lobby fechado (ADR 0056, Fase 2B1)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, time, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_TOKEN_HASH_SECRET
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking, BookingParticipant
from app.modules.catalog_v2.models import CatalogV2SeasonPass
from app.modules.catalog_v2.seed import get_active_product, seed_catalog_v2
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyPoll
from app.modules.identity.models import User
from app.modules.identity.sessions import SessionService
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.profile.models import UserProfile
from app.modules.tickets.models import TicketLedgerEntry, TicketLot
from app.modules.venues.models import (
    VenueAvailability,
    VenueBlackout,
    VenueSpace,
    VenueSport,
)
from tests.helpers_results import make_format

NOW = datetime.now(UTC)
START = (NOW + timedelta(days=2)).replace(hour=18, minute=0, second=0, microsecond=0)
END = START + timedelta(minutes=60)
CHEAPEST = "economica_dia"
PUBLIC = "PUBLIC"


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


def add_private_space(
    session: Session,
    sport_id: UUID,
    *,
    name: str,
    price_cents: int,
) -> tuple[OrganizationVenue, VenueSpace]:
    organization = Organization(
        name=f"Arena {name}",
        verification_status="verified",
        payout_status="active",
        pix_key="12345678000199",
        pix_key_type="cnpj",
        legal_document="12345678000199",
    )
    session.add(organization)
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=f"Venue {name}",
        timezone="UTC",
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(
        organization_venue_id=venue.id,
        name=name,
        price_cents=price_cents,
    )
    session.add(space)
    session.flush()
    session.add(VenueSport(venue_space_id=space.id, sport_id=sport_id))
    session.add(
        VenueAvailability(
            venue_space_id=space.id,
            weekday=START.isoweekday(),
            start_time=time(17, 0),
            end_time=time(23, 0),
            price_cents=price_cents,
            slot_minutes=60,
        )
    )
    session.flush()
    return venue, space


def add_public_space(
    session: Session,
    sport_id: UUID,
    *,
    name: str = "Praça pública",
) -> tuple[OrganizationVenue, VenueSpace]:
    organization = Organization(name=f"JOGA {name}", is_platform=True)
    session.add(organization)
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=f"Local {name}",
        timezone="UTC",
        is_public=True,
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(
        organization_venue_id=venue.id,
        name=name,
        price_cents=0,
    )
    session.add(space)
    session.flush()
    session.add(VenueSport(venue_space_id=space.id, sport_id=sport_id))
    session.add(
        VenueAvailability(
            venue_space_id=space.id,
            weekday=START.isoweekday(),
            start_time=time(17, 0),
            end_time=time(23, 0),
            price_cents=0,
            slot_minutes=60,
        )
    )
    session.flush()
    return venue, space


def setup_lobby(
    api: TestClient,
    session: Session,
    *,
    court_type: str = "PRIVATE",
) -> dict[str, object]:
    owner_id, owner_token = make_user(session, display_name="Dono")
    give_pass(session, owner_id)
    give_tickets(session, owner_id, 50)
    _, sport_format = make_format(session, team_size=5)
    response = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": court_type,
            "payment_split": "OWNER_100",
            "level": "intermediate",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
        },
    )
    assert response.status_code == 201, response.text
    lobby = response.json()
    member_id, member_token = make_user(session, display_name="Membro")
    give_tickets(session, member_id, 50)
    joined = api.post(
        f"/api/v1/closed-lobbies/{lobby['id']}/join",
        headers=bearer(member_token),
    )
    assert joined.status_code == 200, joined.text
    return {
        "lobby": lobby,
        "format": sport_format,
        "owner_id": owner_id,
        "owner_token": owner_token,
        "member_id": member_id,
        "member_token": member_token,
    }


def run_poll(
    api: TestClient,
    session: Session,
    context: dict[str, object],
    *,
    category: str,
    who_decides: str,
) -> dict[str, object]:
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    owner_token = str(context["owner_token"])
    member_token = str(context["member_token"])
    opened = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll",
        headers=bearer(owner_token),
    )
    assert opened.status_code == 201, opened.text
    for token in (owner_token, member_token):
        voted = api.post(
            f"/api/v1/closed-lobbies/{lobby_id}/poll/vote",
            headers=bearer(token),
            json={"category": category, "who_decides": who_decides},
        )
        assert voted.status_code == 200, voted.text
    poll = session.scalars(
        select(ClosedLobbyPoll).where(ClosedLobbyPoll.lobby_id == UUID(str(lobby_id)))
    ).one()
    poll.closes_at = NOW - timedelta(seconds=1)
    poll.opened_at = poll.closes_at - timedelta(minutes=10)
    session.commit()
    executed = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll/execute",
        headers=bearer(owner_token),
    )
    assert executed.status_code == 200, executed.text
    return executed.json()


def error_code(response: Response) -> str:
    return str(response.json()["detail"]["code"])


def test_system_owner_selects_cheapest_and_creates_pending_booking(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    _, expensive = add_private_space(db_session, sport_id, name="Cara", price_cents=11_000)
    _, cheap = add_private_space(db_session, sport_id, name="Barata", price_cents=10_000)
    run_poll(api, db_session, context, category=CHEAPEST, who_decides="SYSTEM")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    listed = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/courts",
        headers=bearer(str(context["member_token"])),
    )
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert body["category"] == CHEAPEST
    assert body["chooser"] == "SYSTEM"
    assert body["total"] == 2
    assert body["items"][0]["space_id"] == str(cheap.id)
    assert body["items"][0]["tickets_per_seat"] == 5

    denied = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["member_token"])),
        json={},
    )
    assert denied.status_code == 403
    assert error_code(denied) == "not_lobby_owner"

    selected = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert selected.status_code == 200, selected.text
    view = selected.json()
    assert view["status"] == "COURT_PENDING"
    assert view["category"] == CHEAPEST
    assert view["court"]["space_id"] == str(cheap.id)
    assert view["court"]["price_cents"] == 10_000
    assert view["court"]["tickets_per_seat"] == 5
    assert view["booking"]["status"] == "PAYMENT_PENDING"
    assert view["booking"]["tickets_per_seat"] == 5

    booking = db_session.scalars(
        select(Booking).where(Booking.id == UUID(view["booking"]["id"]))
    ).one()
    assert booking.closed_lobby_id == UUID(str(lobby_id))
    assert booking.lobby_id is None
    assert booking.status == "PAYMENT_PENDING"
    assert booking.tickets_per_seat == 5
    assert booking.price_cents == 10_000
    participants = db_session.scalars(
        select(BookingParticipant).where(BookingParticipant.booking_id == booking.id)
    ).all()
    assert len(participants) == 2
    assert {item.payment_status for item in participants} == {"PENDING"}
    assert sum(item.tickets_consumed for item in participants) == 0

    lobby = db_session.get(ClosedLobby, UUID(str(lobby_id)))
    assert lobby is not None
    assert lobby.booking_id == booking.id
    assert lobby.space_id == cheap.id
    assert lobby.venue_id == cheap.organization_venue_id
    assert lobby.band_code == CHEAPEST
    assert lobby.court_chooser == "SYSTEM"
    assert lobby.poll_id is not None
    assert lobby.status == "COURT_PENDING"

    # Nada foi debitado e a listagem não deve mais tratar a própria reserva
    # como bloqueio.
    assert db_session.scalar(select(func.count()).select_from(TicketLedgerEntry)) == 0
    lots = db_session.scalars(select(TicketLot)).all()
    assert {lot.remaining for lot in lots} == {50}
    again = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["member_token"])),
    )
    assert again.status_code == 200
    assert again.json()["court"]["space_id"] == str(cheap.id)
    assert str(expensive.id) != view["court"]["space_id"]


def test_users_participant_chooses_space_and_outsider_is_denied(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    _, first = add_private_space(db_session, sport_id, name="Primeira", price_cents=10_000)
    _, second = add_private_space(db_session, sport_id, name="Segunda", price_cents=11_000)
    run_poll(api, db_session, context, category=CHEAPEST, who_decides="USERS")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    _, outsider_token = make_user(db_session, display_name="Estranho")
    outsider = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/courts",
        headers=bearer(outsider_token),
    )
    assert outsider.status_code == 404
    assert error_code(outsider) == "not_member"

    missing = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["member_token"])),
        json={},
    )
    assert missing.status_code == 422
    assert error_code(missing) == "invalid_court_choice"

    selected = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["member_token"])),
        json={"space_id": str(second.id)},
    )
    assert selected.status_code == 200, selected.text
    assert selected.json()["court"]["space_id"] == str(second.id)
    assert selected.json()["booking"]["status"] == "PAYMENT_PENDING"

    repeated = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={"space_id": str(first.id)},
    )
    assert repeated.status_code == 409
    assert error_code(repeated) == "court_already_selected"

    idempotent = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={"space_id": str(second.id)},
    )
    assert idempotent.status_code == 200
    assert idempotent.json()["court"]["space_id"] == str(second.id)


def test_space_out_of_winning_category_is_refused(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_private_space(db_session, sport_id, name="Econômica", price_cents=10_000)
    _, premium = add_private_space(db_session, sport_id, name="Premium", price_cents=30_000)
    run_poll(api, db_session, context, category=CHEAPEST, who_decides="USERS")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    refused = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={"space_id": str(premium.id)},
    )
    assert refused.status_code == 422
    assert error_code(refused) == "court_space_out_of_category"


def test_unavailable_space_is_refused(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    _, space = add_private_space(db_session, sport_id, name="Bloqueada", price_cents=10_000)
    run_poll(api, db_session, context, category=CHEAPEST, who_decides="USERS")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    db_session.add(
        VenueBlackout(
            venue_space_id=space.id,
            starts_at=START - timedelta(minutes=30),
            ends_at=END + timedelta(minutes=30),
            reason="manutenção",
        )
    )
    db_session.commit()

    listed = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/courts",
        headers=bearer(str(context["member_token"])),
    )
    assert listed.status_code == 200
    assert listed.json()["items"] == []

    refused = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={"space_id": str(space.id)},
    )
    assert refused.status_code == 409
    assert error_code(refused) == "court_space_unavailable"


def test_public_category_confirms_without_paid_booking(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, court_type="PUBLIC")
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    _, public_space = add_public_space(db_session, sport_id)
    run_poll(api, db_session, context, category=PUBLIC, who_decides="SYSTEM")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    listed = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/courts",
        headers=bearer(str(context["member_token"])),
    )
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert body["total"] == 1
    assert body["items"][0]["is_public"] is True
    assert body["items"][0]["price_cents"] == 0
    assert body["items"][0]["tickets_per_seat"] is None

    selected = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert selected.status_code == 200, selected.text
    view = selected.json()
    assert view["status"] == "CONFIRMED"
    assert view["booking"] is None
    assert view["court"]["space_id"] == str(public_space.id)
    assert view["court"]["price_cents"] == 0
    assert db_session.scalar(select(func.count()).select_from(Booking)) == 0
    assert db_session.scalar(select(func.count()).select_from(TicketLedgerEntry)) == 0

    # Q-64: ``CONFIRMED`` é público e imutável; cancelar não é escolha do dono.
    cancelled = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/cancel",
        headers=bearer(str(context["owner_token"])),
    )
    assert cancelled.status_code == 409, cancelled.text
    assert error_code(cancelled) == "confirmed_lobby"
    stored = db_session.get(ClosedLobby, UUID(str(lobby_id)))
    assert stored is not None
    assert stored.status == "CONFIRMED"


def test_poll_must_be_executed_with_a_winning_category(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_private_space(db_session, sport_id, name="Econômica", price_cents=10_000)
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    no_poll = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/courts",
        headers=bearer(str(context["owner_token"])),
    )
    assert no_poll.status_code == 409
    assert error_code(no_poll) == "poll_not_executed"

    opened = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll",
        headers=bearer(str(context["owner_token"])),
    )
    assert opened.status_code == 201
    before = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert before.status_code == 409
    assert error_code(before) == "poll_not_executed"

    # Sem maioria estrita de categoria a rodada é apurada, mas não escolhe.
    for token, category in (
        (str(context["owner_token"]), "economica_dia"),
        (str(context["member_token"]), "coberta"),
    ):
        voted = api.post(
            f"/api/v1/closed-lobbies/{lobby_id}/poll/vote",
            headers=bearer(token),
            json={"category": category, "who_decides": "SYSTEM"},
        )
        assert voted.status_code == 200, voted.text
    poll = db_session.scalars(
        select(ClosedLobbyPoll).where(ClosedLobbyPoll.lobby_id == UUID(str(lobby_id)))
    ).one()
    poll.closes_at = NOW - timedelta(seconds=1)
    poll.opened_at = poll.closes_at - timedelta(minutes=10)
    db_session.commit()
    executed = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll/execute",
        headers=bearer(str(context["owner_token"])),
    )
    assert executed.status_code == 200
    assert executed.json()["result"]["decision"] == "NO_MAJORITY"

    no_category = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert no_category.status_code == 409
    assert error_code(no_category) == "poll_without_category"


def test_non_participant_cannot_select_court(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_private_space(db_session, sport_id, name="Econômica", price_cents=10_000)
    run_poll(api, db_session, context, category=CHEAPEST, who_decides="USERS")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    _, outsider_token = make_user(db_session, display_name="Estranho")

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(outsider_token),
        json={},
    )
    assert response.status_code == 404
    assert error_code(response) == "not_member"


def test_cancelling_lobby_cancels_pending_booking(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_private_space(db_session, sport_id, name="Econômica", price_cents=10_000)
    run_poll(api, db_session, context, category=CHEAPEST, who_decides="SYSTEM")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]

    selected = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert selected.status_code == 200, selected.text
    booking_id = UUID(selected.json()["booking"]["id"])

    cancelled = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/cancel",
        headers=bearer(str(context["owner_token"])),
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "CANCELLED"
    booking = db_session.get(Booking, booking_id)
    assert booking is not None
    assert booking.status == "CANCELLED"
    assert db_session.scalar(select(func.count()).select_from(TicketLedgerEntry)) == 0
