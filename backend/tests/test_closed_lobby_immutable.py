"""Lobby fechado ``CONFIRMED`` é público e imutável (Q-64/R-52).

Cobre a decisão de produto no domínio: cancelar ou sair de lobby confirmado
falha para qualquer usuário (dono incluído); reserva, Chave de Lobby e tickets
só voltam pelos fluxos de falha do sistema; e cancelar lobby ainda não
confirmado continua liberando a quadra. A regra não tem endpoint novo: os
casos usam ``ClosedLobbyService`` sobre a mesma sessão dos testes de API, como
o fluxo de partida casual já faz.
"""

from __future__ import annotations

from collections.abc import Iterator
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyParticipant,
    ClosedLobbySettlement,
)
from app.modules.closed_lobbies.service import (
    CannotCancelConfirmed,
    ClosedLobbyService,
)
from app.modules.tickets.models import TicketHold, TicketLedgerEntry, TicketLot
from tests.test_closed_lobby_court_api import (
    PUBLIC,
    add_public_space,
    bearer,
    error_code,
    run_poll,
    setup_lobby,
)
from tests.test_closed_lobby_settlement_api import (
    select_private_court,
    settle,
)
from tests.test_closed_lobby_settlement_api import (
    setup_lobby as setup_private_lobby,
)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def _lobby_id(context: dict[str, object]) -> UUID:
    return UUID(str(context["lobby"]["id"]))  # type: ignore[index]


def confirmed_public_lobby(api_client: TestClient, session: Session) -> dict[str, object]:
    """Confirma a categoria pública: ``CONFIRMED`` sem reserva (bug do R-52)."""

    context = setup_lobby(api_client, session, court_type="PUBLIC")
    sport_id = context["format"].sport_id  # type: ignore[union-attr]
    add_public_space(session, sport_id)
    run_poll(api_client, session, context, category=PUBLIC, who_decides="SYSTEM")
    lobby_id = context["lobby"]["id"]  # type: ignore[index]
    selected = api_client.post(
        f"/api/v1/closed-lobbies/{lobby_id}/court",
        headers=bearer(str(context["owner_token"])),
        json={},
    )
    assert selected.status_code == 200, selected.text
    assert selected.json()["status"] == "CONFIRMED"
    assert selected.json()["booking"] is None
    return context


def confirmed_private_lobby(api_client: TestClient, session: Session) -> dict[str, object]:
    """Confirma a quadra privada: ``CONFIRMED`` com reserva paga."""

    context = setup_private_lobby(api_client, session, payment_split="OWNER_100", members=2)
    view = select_private_court(api_client, session, context)
    assert view["status"] == "COURT_PENDING"
    settle(api_client, context, str(context["owner_token"]))
    lobby = session.get(ClosedLobby, _lobby_id(context))
    assert lobby is not None
    assert lobby.status == "CONFIRMED"
    return context


def participant_count(session: Session, lobby_id: UUID) -> int:
    return int(
        session.scalar(
            select(func.count())
            .select_from(ClosedLobbyParticipant)
            .where(ClosedLobbyParticipant.lobby_id == lobby_id)
        )
        or 0
    )


def test_confirmed_lobby_without_booking_cannot_be_cancelled(
    api: TestClient,
    db_session: Session,
) -> None:
    context = confirmed_public_lobby(api, db_session)
    lobby_id = _lobby_id(context)
    stored = db_session.get(ClosedLobby, lobby_id)
    assert stored is not None
    assert stored.booking_id is None
    space_id = stored.space_id

    with pytest.raises(CannotCancelConfirmed):
        ClosedLobbyService(db_session).cancel(lobby_id, context["owner_id"])  # type: ignore[arg-type]

    db_session.expire_all()
    stored = db_session.get(ClosedLobby, lobby_id)
    assert stored is not None
    assert stored.status == "CONFIRMED"
    assert stored.cancelled_at is None
    assert stored.space_id == space_id


def test_confirmed_lobby_with_booking_cannot_be_cancelled(
    api: TestClient,
    db_session: Session,
) -> None:
    context = confirmed_private_lobby(api, db_session)
    lobby_id = _lobby_id(context)
    stored = db_session.get(ClosedLobby, lobby_id)
    assert stored is not None
    booking_id = stored.booking_id
    assert booking_id is not None

    with pytest.raises(CannotCancelConfirmed):
        ClosedLobbyService(db_session).cancel(lobby_id, context["owner_id"])  # type: ignore[arg-type]

    db_session.expire_all()
    stored = db_session.get(ClosedLobby, lobby_id)
    booking = db_session.get(Booking, booking_id)
    assert stored is not None
    assert stored.status == "CONFIRMED"
    assert stored.cancelled_at is None
    assert booking is not None
    assert booking.status == "CONFIRMED"


def test_member_cannot_leave_confirmed_lobby(
    api: TestClient,
    db_session: Session,
) -> None:
    context = confirmed_private_lobby(api, db_session)
    lobby_id = _lobby_id(context)
    member_id = context["member_ids"][0]  # type: ignore[index]

    with pytest.raises(CannotCancelConfirmed):
        ClosedLobbyService(db_session).leave(lobby_id, member_id)  # type: ignore[arg-type]

    db_session.expire_all()
    assert participant_count(db_session, lobby_id) == 2
    assert db_session.get(ClosedLobby, lobby_id).status == "CONFIRMED"  # type: ignore[union-attr]


def test_owner_cannot_leave_confirmed_lobby(
    api: TestClient,
    db_session: Session,
) -> None:
    context = confirmed_public_lobby(api, db_session)
    lobby_id = _lobby_id(context)

    with pytest.raises(CannotCancelConfirmed):
        ClosedLobbyService(db_session).leave(lobby_id, context["owner_id"])  # type: ignore[arg-type]

    db_session.expire_all()
    assert participant_count(db_session, lobby_id) == 2
    assert db_session.get(ClosedLobby, lobby_id).status == "CONFIRMED"  # type: ignore[union-attr]


def test_leave_confirmed_lobby_maps_to_conflict(
    api: TestClient,
    db_session: Session,
) -> None:
    context = confirmed_private_lobby(api, db_session)
    lobby_id = _lobby_id(context)

    response = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/leave",
        headers=bearer(str(context["member_tokens"][0])),  # type: ignore[index]
    )

    assert response.status_code == 409, response.text
    assert error_code(response) == "confirmed_lobby"
    db_session.expire_all()
    assert participant_count(db_session, lobby_id) == 2


def test_cancel_open_lobby_with_booking_releases_reservation(
    api: TestClient,
    db_session: Session,
) -> None:
    """Lobby ainda não confirmado continua cancelável e devolve a quadra."""

    context = setup_private_lobby(api, db_session, payment_split="ALL", members=2)
    select_private_court(api, db_session, context)
    lobby_id = _lobby_id(context)
    member_id = context["member_ids"][0]  # type: ignore[index]
    settle(api, context, str(context["member_tokens"][0]))  # type: ignore[index]
    lot = db_session.scalars(select(TicketLot).where(TicketLot.user_id == member_id)).one()
    assert lot.remaining == 95

    stored = db_session.get(ClosedLobby, lobby_id)
    assert stored is not None
    booking_id = stored.booking_id
    assert booking_id is not None
    # Estado legado/defensivo: ``OPEN`` com reserva; só ``CONFIRMED`` é imutável.
    stored.status = "OPEN"
    db_session.commit()

    lobby = ClosedLobbyService(db_session).cancel(lobby_id, context["owner_id"])  # type: ignore[arg-type]

    assert lobby.status == "CANCELLED"
    assert lobby.cancelled_at is not None
    db_session.refresh(lot)
    assert lot.remaining == 100
    holds = db_session.scalars(select(TicketHold).where(TicketHold.user_id == member_id)).all()
    assert {hold.status for hold in holds} == {"RELEASED"}
    assert db_session.scalar(select(func.count()).select_from(TicketLedgerEntry)) == 0
    booking = db_session.get(Booking, booking_id)
    assert booking is not None
    assert booking.status == "CANCELLED"
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ClosedLobbySettlement)
            .where(ClosedLobbySettlement.lobby_id == lobby_id)
        )
        == 2
    )


def test_cancel_cancelled_lobby_returns_previous_state(
    api: TestClient,
    db_session: Session,
) -> None:
    context = setup_lobby(api, db_session)
    lobby_id = _lobby_id(context)
    service = ClosedLobbyService(db_session)

    first = service.cancel(lobby_id, context["owner_id"])  # type: ignore[arg-type]
    assert first.status == "CANCELLED"
    assert first.cancelled_at is not None
    cancelled_at = first.cancelled_at

    second = service.cancel(lobby_id, context["owner_id"])  # type: ignore[arg-type]

    assert second.id == first.id
    assert second.status == "CANCELLED"
    assert second.cancelled_at == cancelled_at
