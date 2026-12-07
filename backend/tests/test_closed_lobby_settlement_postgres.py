"""Concorrência do pagamento do rateio do lobby fechado (Fase 2B2).

Roda só com ``JOGA_TEST_DATABASE_URL`` e usa schema isolado. Duas sessões
chamam ``settle`` para o mesmo jogador ao mesmo tempo; o lock do lobby e da
linha de rateio deve produzir um único consumo de tickets.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta

import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.infrastructure.database.base import Base
from app.modules.bookings.models import Booking, BookingParticipant
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyParticipant,
    ClosedLobbySettlement,
)
from app.modules.closed_lobbies.service import ClosedLobbyService
from app.modules.identity.models import User
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.tickets.models import TicketHold, TicketLedgerEntry, TicketLot
from app.modules.venues.models import VenueAvailability, VenueSpace
from tests.helpers_results import make_format

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "closed_lobby_settlement_test"
START = datetime(2026, 12, 15, 18, 0, tzinfo=UTC)
END = START + timedelta(minutes=60)

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="JOGA_TEST_DATABASE_URL não definido; teste de concorrência ignorado",
)


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    assert TEST_DATABASE_URL is not None
    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        connection.execute(text(f"CREATE SCHEMA {SCHEMA}"))
    admin_engine.dispose()

    database_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True).execution_options(
        schema_translate_map={None: SCHEMA}
    )
    Base.metadata.create_all(database_engine)
    yield database_engine
    Base.metadata.drop_all(database_engine)
    database_engine.dispose()

    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
    admin_engine.dispose()


@pytest.fixture
def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def test_concurrent_settle_consumes_only_once(
    session_factory: sessionmaker[Session],
) -> None:
    with session_factory() as session:
        first = User(status="active")
        second = User(status="active")
        session.add_all([first, second])
        session.flush()

        _, sport_format = make_format(session, team_size=5)
        organization = Organization(name="Arena Concorrência")
        session.add(organization)
        session.flush()
        venue = OrganizationVenue(
            organization_id=organization.id,
            name="Arena Centro",
            timezone="UTC",
        )
        session.add(venue)
        session.flush()
        space = VenueSpace(organization_venue_id=venue.id, name="Quadra 1")
        session.add(space)
        session.flush()
        session.add(
            VenueAvailability(
                venue_space_id=space.id,
                weekday=START.isoweekday(),
                start_time=time(17, 0),
                end_time=time(23, 0),
                price_cents=10_000,
                slot_minutes=60,
            )
        )

        lobby = ClosedLobby(
            owner_id=first.id,
            format_id=sport_format.id,
            format_version=sport_format.version,
            court_type="PRIVATE",
            payment_split="ALL",
            status="COURT_PENDING",
            level="intermediate",
            scheduled_start_at=START,
            scheduled_end_at=END,
            duration_minutes=60,
            min_players=2,
            max_players=sport_format.total_participants,
        )
        session.add(lobby)
        session.flush()
        session.add_all(
            [
                ClosedLobbyParticipant(
                    lobby_id=lobby.id,
                    user_id=first.id,
                    team=1,
                    level="intermediate",
                ),
                ClosedLobbyParticipant(
                    lobby_id=lobby.id,
                    user_id=second.id,
                    team=2,
                    level="intermediate",
                ),
            ]
        )

        booking = Booking(
            closed_lobby_id=lobby.id,
            organization_id=organization.id,
            organization_venue_id=venue.id,
            venue_space_id=space.id,
            created_by=first.id,
            status="PAYMENT_PENDING",
            starts_at=START,
            ends_at=END,
            price_cents=10_000,
            seats=2,
            tickets_per_seat=5,
            policy_version="v1",
            cancellation_policy="full_refund_until_confirmed",
            players_per_team=5,
        )
        session.add(booking)
        session.flush()
        lobby.booking_id = booking.id
        session.add_all(
            [
                BookingParticipant(
                    booking_id=booking.id,
                    user_id=first.id,
                    seat=1,
                    contribution_cents=5_000,
                    space_charge_cents=5_000,
                ),
                BookingParticipant(
                    booking_id=booking.id,
                    user_id=second.id,
                    seat=2,
                    contribution_cents=5_000,
                    space_charge_cents=5_000,
                ),
            ]
        )
        session.add_all(
            [
                ClosedLobbySettlement(
                    lobby_id=lobby.id,
                    user_id=first.id,
                    required_tickets=5,
                    status="PENDING",
                ),
                ClosedLobbySettlement(
                    lobby_id=lobby.id,
                    user_id=second.id,
                    required_tickets=5,
                    status="PENDING",
                ),
            ]
        )
        session.add_all(
            [
                TicketLot(
                    user_id=first.id,
                    source="free_level",
                    original_amount=10,
                    remaining=10,
                ),
                TicketLot(
                    user_id=second.id,
                    source="free_level",
                    original_amount=10,
                    remaining=10,
                ),
            ]
        )
        session.commit()
        lobby_id = lobby.id
        user_id = first.id
        other_id = second.id

    barrier = threading.Barrier(2)

    def worker() -> str:
        with session_factory() as session:
            barrier.wait(timeout=10)
            try:
                ClosedLobbyService(session).settle(lobby_id, user_id)
                session.commit()
                return "ok"
            except Exception as exc:  # noqa: BLE001 - o teste reporta o tipo
                session.rollback()
                return type(exc).__name__

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(worker) for _ in range(2)]
        outcomes = [item.result(timeout=30) for item in results]

    assert outcomes == ["ok", "ok"]

    with session_factory() as session:
        row = session.scalars(
            select(ClosedLobbySettlement).where(
                ClosedLobbySettlement.lobby_id == lobby_id,
                ClosedLobbySettlement.user_id == user_id,
            )
        ).one()
        assert row.status == "PAID"
        assert row.paid_tickets == 5
        # Pagamento parcial só reserva: nenhum consumo no ledger.
        assert (
            session.scalar(
                select(func.count())
                .select_from(TicketLedgerEntry)
                .where(TicketLedgerEntry.source == "consumption")
            )
            == 0
        )
        holds = session.scalars(
            select(TicketHold).where(
                TicketHold.user_id == user_id,
                TicketHold.status == "HELD",
            )
        ).all()
        assert sum(hold.amount for hold in holds) == 5
        lot = session.scalars(select(TicketLot).where(TicketLot.user_id == user_id)).one()
        assert lot.remaining == 5

    # A última parte fecha o lobby e transforma os holds em consumo único.
    with session_factory() as session:
        ClosedLobbyService(session).settle(lobby_id, other_id)
        session.commit()

    with session_factory() as session:
        assert (
            session.scalar(
                select(func.count())
                .select_from(TicketLedgerEntry)
                .where(TicketLedgerEntry.source == "consumption")
            )
            == 2
        )
        statuses = set(
            session.scalars(
                select(TicketHold.status).where(TicketHold.user_id.in_({user_id, other_id}))
            ).all()
        )
        assert statuses == {"CONSUMED"}
