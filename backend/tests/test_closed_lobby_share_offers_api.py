"""API da cota solidária em lobby fechado (ADR 0083)."""

from __future__ import annotations

from collections.abc import Iterator
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyShareOffer,
)
from app.modules.outbox.models import OutboxEvent
from app.modules.tickets.models import TicketHold, TicketLot
from tests.test_closed_lobby_court_api import bearer, error_code, make_user
from tests.test_closed_lobby_settlement_api import (
    booking_for,
    consumption_count,
    select_private_court,
    set_balance,
    settle,
    settlement,
    setup_lobby,
)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def post_offer(
    api_client: TestClient,
    context: dict[str, object],
    percent: int,
    *,
    token: str | None = None,
    idempotency_key: str | None = None,
):
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    headers = bearer(token or str(context["owner_token"]))
    if idempotency_key is not None:
        headers["Idempotency-Key"] = idempotency_key
    return api_client.post(
        f"/api/v1/closed-lobbies/{lobby_id}/share-offers",
        headers=headers,
        json={"percent": percent},
    )


def withdraw_offer(
    api_client: TestClient,
    context: dict[str, object],
    offer_id: str,
    *,
    token: str | None = None,
):
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    return api_client.delete(
        f"/api/v1/closed-lobbies/{lobby_id}/share-offers/{offer_id}",
        headers=bearer(token or str(context["owner_token"])),
    )


def items_by_user(view: dict[str, object]) -> dict[str, dict[str, object]]:
    return {str(item["user_id"]): item for item in view["items"]}  # type: ignore[union-attr]


def offer_rows(session: Session, lobby_id: UUID) -> list[ClosedLobbyShareOffer]:
    return list(
        session.scalars(
            select(ClosedLobbyShareOffer).where(ClosedLobbyShareOffer.lobby_id == lobby_id)
        ).all()
    )


def outbox_types(session: Session) -> list[str]:
    return [event.event_type for event in session.scalars(select(OutboxEvent)).all()]


def test_settlement_exposes_base_discount_final_and_offer_badge(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=4)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]

    before = settlement(api, context)
    assert before["total_tickets"] == 20
    for item in before["items"]:
        assert item["base_tickets"] == 5
        assert item["discount_tickets"] == 0
        assert item["final_tickets"] == 5
        assert item["required_tickets"] == 5
        assert item["sponsor_percent"] is None

    created = post_offer(api, context, 20)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["offer"]["effective_tickets"] == 4
    assert body["offer"]["effective_percent"] == 20
    assert body["offer"]["held_tickets"] == 4
    assert body["offer"]["status"] == "ACTIVE"
    assert body["offer"]["capped"] is False

    view = body["settlement"]
    by_user = items_by_user(view)
    owner = by_user[str(context["owner_id"])]
    assert owner["base_tickets"] == 5
    assert owner["final_tickets"] == 9
    assert owner["required_tickets"] == 9
    assert owner["sponsor_percent"] == 20
    member_finals = sorted(
        int(item["final_tickets"])
        for user_id, item in by_user.items()
        if user_id != str(context["owner_id"])
    )
    assert member_finals == [3, 4, 4]
    assert sum(int(item["final_tickets"]) for item in view["items"]) == 20
    assert sum(int(item["discount_tickets"]) for item in view["items"]) == 4

    holds = db_session.scalars(
        select(TicketHold).where(
            TicketHold.ref_type == "closed_lobby_share_offer",
            TicketHold.status == "HELD",
        )
    ).all()
    assert sum(hold.amount for hold in holds) == 4
    lot = db_session.scalars(
        select(TicketLot).where(TicketLot.user_id == context["owner_id"])
    ).one()
    assert lot.remaining == 96

    assert "share_offer.created" in outbox_types(db_session)
    assert "share_recalculated" in outbox_types(db_session)
    assert db_session.get(ClosedLobby, lobby_id) is not None


def test_withdraw_offer_restores_base_and_releases_hold(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=4)
    select_private_court(api, db_session, context)
    lobby_id = UUID(str(context["lobby"]["id"]))  # type: ignore[index]
    created = post_offer(api, context, 20)
    offer_id = created.json()["offer"]["id"]

    withdrawn = withdraw_offer(api, context, offer_id)
    assert withdrawn.status_code == 200, withdrawn.text
    body = withdrawn.json()
    assert body["offer"]["status"] == "WITHDRAWN"
    assert body["offer"]["held_tickets"] == 0
    view = body["settlement"]
    for item in view["items"]:
        assert item["final_tickets"] == 5
        assert item["discount_tickets"] == 0
        assert item["sponsor_percent"] is None
    assert sum(int(item["final_tickets"]) for item in view["items"]) == 20

    assert {
        hold.status
        for hold in db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_share_offer")
        ).all()
    } == {"RELEASED"}
    lot = db_session.scalars(
        select(TicketLot).where(TicketLot.user_id == context["owner_id"])
    ).one()
    assert lot.remaining == 100
    assert len(offer_rows(db_session, lobby_id)) == 1

    repeated = withdraw_offer(api, context, offer_id)
    assert repeated.status_code == 409
    assert error_code(repeated) == "share_offer_not_active"

    missing = withdraw_offer(api, context, str(uuid4()))
    assert missing.status_code == 404
    assert error_code(missing) == "share_offer_not_found"


def test_later_offer_zeroing_a_sponsor_voids_previous_offer(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=3)
    select_private_court(api, db_session, context)
    owner_id = str(context["owner_id"])
    sponsor_id = context["member_ids"][0]
    sponsor_token = str(context["member_tokens"][0])

    first = post_offer(api, context, 20)
    assert first.status_code == 201, first.text
    by_user = items_by_user(first.json()["settlement"])
    assert by_user[owner_id]["final_tickets"] == 8

    second = post_offer(api, context, 100, token=sponsor_token)
    assert second.status_code == 201, second.text
    view = settlement(api, context)
    by_user = items_by_user(view)
    assert by_user[owner_id]["final_tickets"] == 0
    assert by_user[owner_id]["status"] == "WAIVED"
    assert by_user[owner_id]["sponsor_percent"] is None
    assert by_user[str(sponsor_id)]["final_tickets"] == 15
    assert by_user[str(sponsor_id)]["sponsor_percent"] == 66
    assert sum(int(item["final_tickets"]) for item in view["items"]) == 15

    offers = offer_rows(db_session, UUID(str(context["lobby"]["id"])))
    statuses = {str(offer.id): offer.status for offer in offers}
    assert statuses[first.json()["offer"]["id"]] == "VOIDED"
    assert statuses[second.json()["offer"]["id"]] == "ACTIVE"
    assert "share_offer.voided" in outbox_types(db_session)
    hold_statuses = {
        hold.status
        for hold in db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_share_offer")
        ).all()
    }
    assert "HELD" in hold_statuses
    assert "RELEASED" in hold_statuses


def test_owner_100_non_owner_offer_reopens_waived_row(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_100", members=2)
    select_private_court(api, db_session, context)
    member_id = context["member_ids"][0]
    member_token = str(context["member_tokens"][0])

    before = settlement(api, context, member_token)
    assert before["viewer"]["status"] == "WAIVED"
    assert before["viewer"]["required_tickets"] == 0

    created = post_offer(api, context, 20, token=member_token)
    assert created.status_code == 201, created.text
    by_user = items_by_user(settlement(api, context))
    assert by_user[str(member_id)]["status"] == "PENDING"
    assert by_user[str(member_id)]["final_tickets"] == 2
    assert by_user[str(member_id)]["sponsor_percent"] == 20
    assert by_user[str(context["owner_id"])]["final_tickets"] == 8

    paid = settle(api, context, member_token)
    assert paid["viewer"]["status"] == "PAID"
    assert paid["viewer"]["paid_tickets"] == 2


def test_invalid_step_and_non_participant_are_rejected(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)

    invalid = post_offer(api, context, 7)
    assert invalid.status_code == 422
    assert error_code(invalid) == "share_offer_invalid_step"

    _, outsider_token = make_user(db_session, display_name="Fora")
    outsider = post_offer(api, context, 10, token=outsider_token)
    assert outsider.status_code == 404
    assert error_code(outsider) == "not_member"


def test_offer_is_capped_when_it_exceeds_remaining_others_quota(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=4)
    select_private_court(api, db_session, context)

    first = post_offer(api, context, 20)
    assert first.status_code == 201, first.text

    capped = post_offer(api, context, 100)
    assert capped.status_code == 201, capped.text
    body = capped.json()
    assert body["offer"]["requested_percent"] == 100
    assert body["offer"]["effective_percent"] == 55
    assert body["offer"]["effective_tickets"] == 11
    assert body["offer"]["capped"] is True
    view = body["settlement"]
    by_user = items_by_user(view)
    assert by_user[str(context["owner_id"])]["final_tickets"] == 20
    assert by_user[str(context["owner_id"])]["sponsor_percent"] == 75
    assert all(
        item["final_tickets"] == 0
        for item in view["items"]
        if str(item["user_id"]) != str(context["owner_id"])
    )
    assert "share_offer.capped" in outbox_types(db_session)


def test_offer_without_other_quota_is_rejected_with_above_cap(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_100", members=2)
    select_private_court(api, db_session, context)

    response = post_offer(api, context, 5)

    assert response.status_code == 409
    assert error_code(response) == "share_offer_above_cap"
    assert response.json()["detail"]["max_tickets"] == 0


def test_insufficient_balance_for_final_quota_is_rejected(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    member_id = context["member_ids"][0]
    set_balance(db_session, member_id, 2)

    response = post_offer(api, context, 20, token=str(context["member_tokens"][0]))

    assert response.status_code == 409
    detail = response.json()["detail"]
    assert detail["code"] == "insufficient_tickets"
    assert detail["required"] == 7
    assert detail["available"] == 2
    assert detail["missing"] == 5


def test_offer_is_locked_after_first_payment(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    created = post_offer(api, context, 20)
    assert created.status_code == 201

    settle(api, context, str(context["owner_token"]))
    blocked = post_offer(api, context, 5, token=str(context["member_tokens"][0]))

    assert blocked.status_code == 409
    assert error_code(blocked) == "share_offer_window_closed"


def test_settle_applies_offer_hold_and_emits_share_consumed(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    owner_id = context["owner_id"]
    member_id = context["member_ids"][0]
    member_token = str(context["member_tokens"][0])
    post_offer(api, context, 20)

    owner_lot = db_session.scalars(select(TicketLot).where(TicketLot.user_id == owner_id)).one()
    assert owner_lot.remaining == 98

    first = settle(api, context, str(context["owner_token"]))
    assert first["viewer"]["required_tickets"] == 7
    assert first["viewer"]["status"] == "PAID"
    assert first["all_paid"] is False
    db_session.refresh(owner_lot)
    assert owner_lot.remaining == 93  # 100 - hold de 7, depois de devolver o extra
    assert consumption_count(db_session) == 0

    done = settle(api, context, member_token)
    assert done["viewer"]["required_tickets"] == 3
    assert done["status"] == "CONFIRMED"
    assert done["all_paid"] is True
    assert consumption_count(db_session) == 2

    offer_holds = db_session.scalars(
        select(TicketHold).where(TicketHold.ref_type == "closed_lobby_share_offer")
    ).all()
    assert {hold.status for hold in offer_holds} == {"RELEASED"}
    settlement_holds = db_session.scalars(
        select(TicketHold).where(TicketHold.ref_type == "closed_lobby_settlement")
    ).all()
    assert {hold.status for hold in settlement_holds} == {"CONSUMED"}
    assert sum(hold.amount for hold in settlement_holds) == 10

    member_lot = db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).one()
    assert member_lot.remaining == 97
    assert "share_consumed" in outbox_types(db_session)


def test_kick_beneficiary_reapplies_offer_on_remaining_composition(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=4)
    select_private_court(api, db_session, context)
    owner_id = context["owner_id"]
    first_member = context["member_ids"][0]
    kicked = context["member_ids"][1]
    post_offer(api, context, 20)

    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    response = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/participants/{kicked}/kick",
        headers=bearer(str(context["owner_token"])),
    )

    assert response.status_code == 200, response.text
    body = response.json()
    by_user = items_by_user(body)
    assert by_user[str(kicked)]["status"] == "KICKED"
    assert by_user[str(owner_id)]["required_tickets"] == 12
    assert by_user[str(owner_id)]["sponsor_percent"] == 20
    assert by_user[str(first_member)]["required_tickets"] == 4
    active = [item for item in body["items"] if item["status"] != "KICKED"]
    assert sum(int(item["final_tickets"]) for item in active) == 20


def test_kick_sponsor_voids_offer_and_releases_hold(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=4)
    select_private_court(api, db_session, context)
    sponsor_id = context["member_ids"][0]
    sponsor_token = str(context["member_tokens"][0])
    created = post_offer(api, context, 20, token=sponsor_token)
    assert created.status_code == 201
    assert db_session.scalars(
        select(TicketHold).where(
            TicketHold.ref_type == "closed_lobby_share_offer",
            TicketHold.status == "HELD",
        )
    ).all()

    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    response = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/participants/{sponsor_id}/kick",
        headers=bearer(str(context["owner_token"])),
    )

    assert response.status_code == 200, response.text
    by_user = items_by_user(response.json())
    assert by_user[str(sponsor_id)]["status"] == "KICKED"
    assert "share_offer.voided" in outbox_types(db_session)
    assert {
        hold.status
        for hold in db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_share_offer")
        ).all()
    } == {"RELEASED"}
    assert "share_hold.released" in outbox_types(db_session)


def test_cancel_releases_offer_hold_without_consumption(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    owner_id = context["owner_id"]
    post_offer(api, context, 20)
    lot = db_session.scalars(select(TicketLot).where(TicketLot.user_id == owner_id)).one()
    assert lot.remaining == 98

    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    cancelled = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/cancel",
        headers=bearer(str(context["owner_token"])),
    )

    assert cancelled.status_code == 200, cancelled.text
    db_session.refresh(lot)
    assert lot.remaining == 100
    assert consumption_count(db_session) == 0
    assert {offer.status for offer in offer_rows(db_session, UUID(str(lobby_id)))} == {"VOIDED"}
    assert {
        hold.status
        for hold in db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_share_offer")
        ).all()
    } == {"RELEASED"}


def test_idempotency_replays_and_conflicts(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)

    first = post_offer(api, context, 20, idempotency_key="offer-1")
    second = post_offer(api, context, 20, idempotency_key="offer-1")

    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["offer"]["id"] == second.json()["offer"]["id"]
    assert len(offer_rows(db_session, UUID(str(context["lobby"]["id"])))) == 1

    conflict = post_offer(api, context, 10, idempotency_key="offer-1")
    assert conflict.status_code == 409
    assert error_code(conflict) == "idempotency_conflict"


def test_without_offer_regression_keeps_2b2_settlement(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session, payment_split="OWNER_50", members=3)
    select_private_court(api, db_session, context)

    view = settlement(api, context)
    assert view["total_tickets"] == 15
    by_user = items_by_user(view)
    owner = by_user[str(context["owner_id"])]
    assert owner["required_tickets"] == 8
    assert owner["base_tickets"] == 8
    assert owner["discount_tickets"] == 0
    assert owner["sponsor_percent"] is None
    members = [item for user_id, item in by_user.items() if user_id != str(context["owner_id"])]
    assert sorted(int(item["required_tickets"]) for item in members) == [3, 4]
    assert all(item["final_tickets"] == item["required_tickets"] for item in view["items"])
    assert offer_rows(db_session, UUID(str(context["lobby"]["id"]))) == []
    assert (
        db_session.scalars(
            select(TicketHold).where(TicketHold.ref_type == "closed_lobby_share_offer")
        ).all()
        == []
    )

    settle(api, context, str(context["member_tokens"][0]))
    assert booking_for(db_session, UUID(str(context["lobby"]["id"]))).status == ("PAYMENT_PENDING")
    settle(api, context, str(context["owner_token"]))
    done = settle(api, context, str(context["member_tokens"][1]))
    assert done["status"] == "CONFIRMED"
    assert done["viewer"]["user_id"] == str(context["member_ids"][1])
    assert done["viewer"]["paid_tickets"] in {3, 4}
