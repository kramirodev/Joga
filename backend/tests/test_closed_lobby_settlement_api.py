"""Rateio em tickets, pagamento e kick do lobby fechado (Fase 2B2)."""

from __future__ import annotations

from collections.abc import Iterator
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking, BookingParticipant
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyParticipant,
    ClosedLobbySettlement,
)
from app.modules.closed_lobbies.service import split_settlement_tickets
from app.modules.notifications.models import Notification
from app.modules.tickets.models import TicketHold, TicketLedgerEntry, TicketLot
from tests.helpers_results import make_format

# O helper de API reaproveita as fÃ¡bricas da fase 2B1: usuÃ¡rio, passe, tickets,
# espaÃ§o privado, enquete e cliente com sessÃ£o isolada.
from tests.test_closed_lobby_court_api import (
    CHEAPEST,
    START,
    add_private_space,
    bearer,
    error_code,
    give_pass,
    give_tickets,
    make_user,
    run_poll,
)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def setup_lobby(
    api_client: TestClient,
    session: Session,
    *,
    payment_split: str = "OWNER_100",
    members: int = 2,
) -> dict[str, object]:
    owner_id, owner_token = make_user(session, display_name="Dono")
    give_pass(session, owner_id)
    give_tickets(session, owner_id, 100)
    _, sport_format = make_format(session, team_size=5)
    created = api_client.post(
        "/api/v1/closed-lobbies",
        headers=bearer(owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PRIVATE",
            "payment_split": payment_split,
            "level": "intermediate",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
        },
    )
    assert created.status_code == 201, created.text
    lobby = created.json()
    member_ids: list[UUID] = []
    member_tokens: list[str] = []
    for index in range(members - 1):
        member_id, member_token = make_user(session, display_name=f"Membro {index + 1}")
        give_tickets(session, member_id, 100)
        joined = api_client.post(
            f"/api/v1/closed-lobbies/{lobby['id']}/join",
            headers=bearer(member_token),
        )
        assert joined.status_code == 200, joined.text
        member_ids.append(member_id)
        member_tokens.append(member_token)
    return {
        "lobby": lobby,
        "format": sport_format,
        "owner_id": owner_id,
        "owner_token": owner_token,
        "member_ids": member_ids,
        "member_tokens": member_tokens,
    }


def select_private_court(
    api_client: TestClient,
    session: Session,
    context: dict[str, object],
    *,
    price_cents: int = 10_000,
) -> dict[str, object]:
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_private_space(session, sport_id, name="Barata", price_cents=price_cents)
    run_poll(
        api_client,
        session,
        {
            "lobby": context["lobby"],
            "owner_token": context["owner_token"],
            "member_token": context["member_tokens"][0],  # type: ignore[index]
        },
        category=CHEAPEST,
        who_decides="SYSTEM",
    )
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    selected = api_client.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert selected.status_code == 200, selected.text
    return selected.json()


def settlement(
    api_client: TestClient,
    context: dict[str, object],
    token: str | None = None,
) -> dict[str, object]:
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    response = api_client.get(
        f"/api/v1/closed-lobbies/{lobby_id}/settlement",
        headers=bearer(token or str(context["owner_token"])),
    )
    assert response.status_code == 200, response.text
    return response.json()


def settle(
    api_client: TestClient,
    context: dict[str, object],
    token: str,
) -> dict[str, object]:
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    response = api_client.post(
        f"/api/v1/closed-lobbies/{lobby_id}/settle",
        headers=bearer(token),
    )
    assert response.status_code == 200, response.text
    return response.json()


def kick(
    api_client: TestClient,
    context: dict[str, object],
    target: UUID,
    *,
    token: str | None = None,
) -> tuple[int, dict[str, object]]:
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    response = api_client.post(
        f"/api/v1/closed-lobbies/{lobby_id}/participants/{target}/kick",
        headers=bearer(token or str(context["owner_token"])),
    )
    return response.status_code, response.json()


def set_balance(session: Session, user_id: UUID, amount: int) -> None:
    lots = list(session.scalars(select(TicketLot).where(TicketLot.user_id == user_id)).all())
    if not lots:
        session.add(
            TicketLot(
                user_id=user_id,
                source="free_level",
                original_amount=amount,
                remaining=amount,
            )
        )
    else:
        for index, lot in enumerate(lots):
            lot.remaining = amount if index == 0 else 0
    session.commit()


def booking_for(session: Session, lobby_id: UUID) -> Booking:
    booking = session.scalars(select(Booking).where(Booking.closed_lobby_id == lobby_id)).one()
    return booking


def booking_participant(
    session: Session,
    booking_id: UUID,
    user_id: UUID,
) -> BookingParticipant:
    return session.scalars(
        select(BookingParticipant).where(
            BookingParticipant.booking_id == booking_id,
            BookingParticipant.user_id == user_id,
        )
    ).one()


def consumption_count(session: Session) -> int:
    return len(
        session.scalars(
            select(TicketLedgerEntry).where(TicketLedgerEntry.source == "consumption")
        ).all()
    )


def test_split_math_for_the_three_modes() -> None:
    owner = UUID(int=10)
    others = [UUID(int=11), UUID(int=12), UUID(int=13)]

    owner_100 = split_settlement_tickets(15, "OWNER_100", owner, [owner, *others])
    assert owner_100[owner] == 15
    assert sum(owner_100.values()) == 15
    assert all(owner_100[user] == 0 for user in others)

    owner_50_single = split_settlement_tickets(10, "OWNER_50", owner, [owner])
    assert owner_50_single[owner] == 10

    owner_50_three = split_settlement_tickets(15, "OWNER_50", owner, [owner, *others[:2]])
    assert owner_50_three[owner] == 8
    assert sorted(owner_50_three[user] for user in others[:2]) == [3, 4]
    assert sum(owner_50_three.values()) == 15

    all_two = split_settlement_tickets(10, "ALL", owner, [owner, others[0]])
    assert all_two == {owner: 5, others[0]: 5}

    all_three = split_settlement_tickets(15, "ALL", owner, [owner, *others[:2]])
    assert all_three[owner] == 5
    assert all_three[others[0]] == 5
    assert all_three[others[1]] == 5

    all_four = split_settlement_tickets(15, "ALL", owner, [owner, *others])
    assert sum(all_four.values()) == 15
    assert all_four[owner] == 6
    assert sorted(all_four[user] for user in others) == [3, 3, 3]


def test_selection_creates_pending_settlements_and_notifications(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_50", members=3)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]

    owner_view = settlement(api, context)
    assert owner_view["payment_split"] == "OWNER_50"
    assert owner_view["total_tickets"] == 15
    assert owner_view["paid_tickets"] == 0
    assert owner_view["payment_deadline"] is not None
    assert owner_view["status"] == "COURT_PENDING"
    assert owner_view["booking_status"] == "PAYMENT_PENDING"
    assert owner_view["all_paid"] is False
    assert len(owner_view["items"]) == 3
    assert owner_view["viewer"]["required_tickets"] == 8
    assert sorted(
        item["required_tickets"]
        for item in owner_view["items"]
        if item["user_id"] != str(context["owner_id"])
    ) == [3, 4]
    assert {item["status"] for item in owner_view["items"]} == {"PENDING"}

    member_view = settlement(api, context, str(context["member_tokens"][0]))
    assert len(member_view["items"]) == 1
    assert member_view["items"][0]["user_id"] == str(context["member_ids"][0])
    assert member_view["viewer"]["required_tickets"] in {3, 4}

    lobby = db_session.get(ClosedLobby, lobby_id)
    assert lobby is not None
    assert lobby.status == "COURT_PENDING"
    assert lobby.payment_deadline is not None
    rows = db_session.scalars(
        select(ClosedLobbySettlement).where(ClosedLobbySettlement.lobby_id == lobby_id)
    ).all()
    assert len(rows) == 3
    assert sum(row.required_tickets for row in rows) == 15
    assert {row.status for row in rows} == {"PENDING"}

    notifications = db_session.scalars(
        select(Notification).where(Notification.kind == "closed_lobby_payment_required")
    ).all()
    assert len(notifications) == 3
    assert {int(item.data["required_tickets"]) for item in notifications} == {3, 4, 8}
    assert db_session.scalars(select(TicketLot)).all()
    assert consumption_count(db_session) == 0

    # A vaga de quem deve zero sÃ³ Ã© quitada quando hÃ¡ confirmaÃ§Ã£o; selecionar a
    # quadra nÃ£o marca ninguÃ©m como pago.
    booking = booking_for(db_session, lobby_id)
    participants = db_session.scalars(
        select(BookingParticipant).where(BookingParticipant.booking_id == booking.id)
    ).all()
    assert {item.payment_status for item in participants} == {"PENDING"}


def test_settle_insufficient_idempotent_and_confirms_when_all_paid(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    member_id = context["member_ids"][0]
    member_token = str(context["member_tokens"][0])

    set_balance(db_session, member_id, 2)
    missing = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/settle",
        headers=bearer(member_token),
    )
    assert missing.status_code == 409
    detail = missing.json()["detail"]
    assert detail == {
        "code": "insufficient_tickets",
        "required": 5,
        "available": 2,
        "missing": 3,
    }
    assert consumption_count(db_session) == 0
    row = db_session.scalars(
        select(ClosedLobbySettlement).where(
            ClosedLobbySettlement.lobby_id == lobby_id,
            ClosedLobbySettlement.user_id == member_id,
        )
    ).one()
    assert row.status == "PENDING"

    set_balance(db_session, member_id, 5)
    first = settle(api, context, member_token)
    assert first["viewer"]["status"] == "PAID"
    assert first["viewer"]["paid_tickets"] == 5
    assert first["all_paid"] is False
    assert first["status"] == "COURT_PENDING"
    # Pagamento parcial fica em hold: ninguém perde ticket ainda.
    assert consumption_count(db_session) == 0
    holds = db_session.scalars(
        select(TicketHold).where(
            TicketHold.user_id == member_id,
            TicketHold.status == "HELD",
        )
    ).all()
    assert sum(hold.amount for hold in holds) == 5

    repeated = settle(api, context, member_token)
    assert repeated["viewer"]["status"] == "PAID"
    assert consumption_count(db_session) == 0
    assert len(
        db_session.scalars(select(TicketHold).where(TicketHold.user_id == member_id)).all()
    ) == len(holds)
    assert (
        db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).one().remaining
        == 0
    )

    owner_done = settle(api, context, str(context["owner_token"]))
    assert owner_done["all_paid"] is True
    assert owner_done["status"] == "CONFIRMED"
    assert owner_done["confirmed"] is True
    assert owner_done["booking_status"] == "CONFIRMED"
    assert consumption_count(db_session) == 2

    lobby = db_session.get(ClosedLobby, lobby_id)
    assert lobby is not None
    assert lobby.status == "CONFIRMED"
    booking = booking_for(db_session, lobby_id)
    assert booking.status == "CONFIRMED"
    participants = db_session.scalars(
        select(BookingParticipant).where(BookingParticipant.booking_id == booking.id)
    ).all()
    assert {item.payment_status for item in participants} == {"PAID"}
    assert sum(item.tickets_consumed for item in participants) == 10
    assert {
        hold.status
        for hold in db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_settlement")
        ).all()
    } == {"CONSUMED"}


def test_generic_booking_payment_cannot_bypass_split(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    booking = booking_for(db_session, lobby_id)

    response = api.post(
        f"/api/v1/bookings/{booking.id}/settle-with-tickets",
        headers=bearer(str(context["member_tokens"][0])),
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "closed_lobby_managed_by_lobby"
    assert consumption_count(db_session) == 0

    cancelled = api.post(
        f"/api/v1/bookings/{booking.id}/cancel",
        headers=bearer(str(context["member_tokens"][0])),
        json={"reason": "tentativa"},
    )
    assert cancelled.status_code == 409
    assert cancelled.json()["detail"]["code"] == "closed_lobby_managed_by_lobby"
    assert booking_for(db_session, lobby_id).status == "PAYMENT_PENDING"


def test_owner_100_waives_non_owner_and_charges_only_owner(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_100", members=2)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    member_id = context["member_ids"][0]

    member_settle = settle(api, context, str(context["member_tokens"][0]))
    assert member_settle["viewer"]["required_tickets"] == 0
    assert member_settle["viewer"]["status"] == "WAIVED"
    assert member_settle["viewer"]["paid_tickets"] == 0
    assert consumption_count(db_session) == 0

    owner_settle = settle(api, context, str(context["owner_token"]))
    assert owner_settle["viewer"]["required_tickets"] == 10
    assert owner_settle["status"] == "CONFIRMED"
    assert owner_settle["all_paid"] is True
    assert consumption_count(db_session) == 1

    booking = booking_for(db_session, lobby_id)
    assert booking.status == "CONFIRMED"
    member_seat = booking_participant(db_session, booking.id, member_id)
    assert member_seat.payment_status == "PAID"
    assert member_seat.tickets_consumed == 0


def test_cancel_before_full_payment_releases_hold_without_consumption(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    member_id = context["member_ids"][0]
    settle(api, context, str(context["member_tokens"][0]))
    lot = db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).one()
    assert lot.remaining == 95
    assert consumption_count(db_session) == 0

    cancelled = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/cancel",
        headers=bearer(str(context["owner_token"])),
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "CANCELLED"
    db_session.refresh(lot)
    assert lot.remaining == 100
    assert consumption_count(db_session) == 0
    holds = db_session.scalars(select(TicketHold).where(TicketHold.user_id == member_id)).all()
    assert {hold.status for hold in holds} == {"RELEASED"}
    assert booking_for(db_session, lobby_id).status == "CANCELLED"


def test_kick_redistributes_all_and_removes_from_lobby_and_booking(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=3)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    target_id = context["member_ids"][1]

    status_code, body = kick(
        api,
        context,
        target_id,
        token=str(context["member_tokens"][0]),
    )
    assert status_code == 403
    assert body["detail"]["code"] == "not_lobby_owner"

    status_code, body = kick(api, context, target_id)
    assert status_code == 200, body
    assert body["total_tickets"] == 15
    assert body["status"] == "COURT_PENDING"
    by_user = {item["user_id"]: item for item in body["items"]}
    assert by_user[str(target_id)]["status"] == "KICKED"
    active = [item for item in body["items"] if item["status"] != "KICKED"]
    assert len(active) == 2
    assert sorted(item["required_tickets"] for item in active) == [7, 8]
    assert sum(item["required_tickets"] for item in active) == 15

    remaining_rows = db_session.scalars(
        select(ClosedLobbyParticipant).where(
            ClosedLobbyParticipant.lobby_id == lobby_id,
            ClosedLobbyParticipant.user_id == target_id,
        )
    ).all()
    assert remaining_rows == []
    booking = booking_for(db_session, lobby_id)
    kicked_seat = booking_participant(db_session, booking.id, target_id)
    assert kicked_seat.active is False
    assert kicked_seat.left_at is not None
    assert booking.seats == 3

    denied = api.get(
        f"/api/v1/closed-lobbies/{lobby_id}/settlement",
        headers=bearer(str(context["member_tokens"][1])),
    )
    assert denied.status_code == 404
    assert error_code(denied) == "not_member"

    # Quem restou paga a parte redistribuÃ­da e a reserva confirma.
    remaining_member = db_session.scalars(
        select(ClosedLobbySettlement).where(
            ClosedLobbySettlement.lobby_id == lobby_id,
            ClosedLobbySettlement.user_id == context["member_ids"][0],
        )
    ).one()
    settle(api, context, str(context["member_tokens"][0]))
    assert remaining_member.status == "PAID"
    done = settle(api, context, str(context["owner_token"]))
    assert done["all_paid"] is True
    assert done["status"] == "CONFIRMED"
    assert consumption_count(db_session) == 2
    assert (
        sum(
            item.tickets_consumed
            for item in db_session.scalars(
                select(BookingParticipant).where(BookingParticipant.booking_id == booking.id)
            ).all()
        )
        == 15
    )


def test_kick_without_pending_payer_keeps_lobby_pending_and_reports_gap(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=3)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    settle(api, context, str(context["owner_token"]))
    settle(api, context, str(context["member_tokens"][0]))

    denied_status, denied = kick(api, context, context["member_ids"][0])
    assert denied_status == 409
    assert denied["detail"]["code"] == "settlement_not_pending"

    status_code, body = kick(api, context, context["member_ids"][1])
    assert status_code == 200, body
    # Não há parte pendente para absorver a sobra; a reserva não confirma em
    # cima de um total descoberto e o contrato mostra o valor pago menor.
    assert body["status"] == "COURT_PENDING"
    assert body["total_tickets"] == 15
    assert body["paid_tickets"] == 10
    assert body["all_paid"] is False
    assert body["booking_status"] == "PAYMENT_PENDING"
    assert body["confirmed"] is False
    assert booking_for(db_session, lobby_id).status == "PAYMENT_PENDING"
    # A vaga descoberta não consome: as partes já pagas continuam em hold.
    assert consumption_count(db_session) == 0
    assert {
        hold.status
        for hold in db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_settlement")
        ).all()
    } == {"HELD"}


def test_kick_owner_50_keeps_creator_half(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_50", members=3)
    select_private_court(api, db_session, context)
    target_id = context["member_ids"][1]

    status_code, body = kick(api, context, target_id)
    assert status_code == 200, body
    by_user = {item["user_id"]: item for item in body["items"]}
    assert by_user[str(context["owner_id"])]["required_tickets"] == 8
    assert by_user[str(context["member_ids"][0])]["required_tickets"] == 7
    assert by_user[str(target_id)]["status"] == "KICKED"
    assert body["total_tickets"] == 15


def test_kick_below_two_cancels_lobby_booking_and_refunds_paid_share(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_50", members=2)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    owner_id = context["owner_id"]
    owner_token = str(context["owner_token"])

    # O dono paga metade; o outro fica pendente e Ã© expulso, deixando 1 jogador.
    settle(api, context, owner_token)
    owner_lot = db_session.scalars(select(TicketLot).where(TicketLot.user_id == owner_id)).one()
    assert owner_lot.remaining == 95

    status_code, body = kick(api, context, context["member_ids"][0])
    assert status_code == 200, body
    assert body["status"] == "CANCELLED"
    assert body["confirmed"] is False
    lobby = db_session.get(ClosedLobby, lobby_id)
    assert lobby is not None
    assert lobby.status == "CANCELLED"
    assert lobby.cancelled_at is not None
    booking = booking_for(db_session, lobby_id)
    assert booking.status == "CANCELLED"
    assert booking.cancellation_reason == "closed_lobby_not_enough_players"
    db_session.refresh(owner_lot)
    assert owner_lot.remaining == 100
