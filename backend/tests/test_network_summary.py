"""Resumo agregado da rede: grátis, passe, amostra mínima e privacidade."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.bookings.models import Booking, BookingParticipant
from app.modules.catalog_v2.seed import seed_catalog_v2
from app.modules.matches.models import Match
from app.modules.matchmaking.models import Lobby
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.venues.models import VenueSpace
from tests.helpers_results import make_format, make_token, make_user

FORBIDDEN_KEYS = {
    "user_id",
    "participants",
    "latitude",
    "longitude",
    "center_lat",
    "center_lng",
    "email",
    "phone",
}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def api_client(
    client: TestClient,
    db_session: Session,
    **settings_overrides: Any,
) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    if settings_overrides:
        base = get_settings()
        client.app.dependency_overrides[get_settings] = lambda: base.model_copy(
            update=settings_overrides
        )
    return client


def collected_keys(payload: Any) -> set[str]:
    if isinstance(payload, dict):
        keys = set(payload)
        for value in payload.values():
            keys |= collected_keys(value)
        return keys
    if isinstance(payload, list):
        keys: set[str] = set()
        for item in payload:
            keys |= collected_keys(item)
        return keys
    return set()


def add_venue(
    session: Session,
    *,
    name: str = "Arena Centro",
    city: str = "São Paulo",
    state: str = "SP",
) -> tuple[OrganizationVenue, VenueSpace]:
    organization = Organization(name=f"{name} {uuid.uuid4().hex[:8]}")
    session.add(organization)
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=name,
        city=city,
        state=state,
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(organization_venue_id=venue.id, name=f"Quadra {name}")
    session.add(space)
    session.flush()
    return venue, space


def add_activity(
    session: Session,
    venue: OrganizationVenue,
    space: VenueSpace,
    *,
    when: datetime,
    seats: int = 10,
    filled: int = 0,
) -> None:
    """Reserva concluída de um lobby, com partida finalizada e presença."""

    _sport, sport_format = make_format(session)
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="completed",
        court_preference="PRIVATE_ONLY",
        scheduled_start_at=when,
        scheduled_end_at=when + timedelta(minutes=60),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        algorithm_version="level_v1",
    )
    session.add(lobby)
    session.flush()
    booking = Booking(
        lobby_id=lobby.id,
        organization_id=venue.organization_id,
        organization_venue_id=venue.id,
        venue_space_id=space.id,
        status="COMPLETED",
        starts_at=when,
        ends_at=when + timedelta(minutes=60),
        price_cents=0,
        venue_price_cents=0,
        fee_cents=0,
        total_cents=0,
        seats=seats,
        policy_version="v1",
        cancellation_policy="standard",
    )
    session.add(booking)
    session.flush()
    for seat in range(1, filled + 1):
        session.add(
            BookingParticipant(
                booking_id=booking.id,
                user_id=make_user(session, available=False),
                seat=seat,
                contribution_cents=0,
                space_charge_cents=0,
                fee_charge_cents=0,
                active=True,
                payment_status="PAID",
                presence_status="PRESENT",
            )
        )
    session.add(
        Match(
            lobby_id=lobby.id,
            state="FINALIZED",
            scheduled_start_at=when,
            scheduled_end_at=when + timedelta(minutes=60),
            confirmation_deadline=when - timedelta(hours=24),
            check_in_opens_at=when - timedelta(hours=1),
            check_in_deadline=when - timedelta(minutes=30),
            substitution_deadline=when - timedelta(minutes=15),
            final_result="TEAM_1",
            finalized_at=when + timedelta(minutes=60),
        )
    )
    session.flush()


def test_summary_requires_authentication(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    response = api.get("/api/v1/network/summary")
    assert response.status_code == 401


def test_free_user_sees_courts_and_movement_without_pass_data(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    venue, space = add_venue(db_session)
    when = datetime.now(UTC) - timedelta(hours=3)
    for _ in range(5):
        add_activity(db_session, venue, space, when=when, seats=10, filled=6)

    response = api.get("/api/v1/network/summary", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["window_days"] == 7
    assert body["minimum_sample"] == 5
    assert body["available"] is True
    assert body["reason"] is None
    assert body["sample_size"] == 10
    assert body["generated_at"]
    assert body["updated_on"]

    court = body["courts"][0]
    assert court["name"] == "Quadra Arena Centro"
    assert court["city"] == "São Paulo"
    assert court["state"] == "SP"
    assert court["matches"] == 5
    assert court["lobbies"] == 5
    assert court["best_slots"][0]["free_seats"] == 20
    assert court["best_slots"][0]["bookings"] == 5

    assert sum(point["matches"] for point in body["movement"]) == 5
    assert sum(point["lobbies"] for point in body["movement"]) == 5

    assert body["pass_only"] == {
        "available": False,
        "reason": "pass_required",
        "density": None,
        "strongest_courts": None,
        "occupancy": None,
    }
    assert not (FORBIDDEN_KEYS & collected_keys(body))
    text = json.dumps(body)
    assert "user_id" not in text
    assert "latitude" not in text
    assert "longitude" not in text


def test_admin_granted_pass_unlocks_density_occupancy_and_strongest(
    client: TestClient, db_session: Session
) -> None:
    seed_catalog_v2(db_session)
    admin_id = make_user(db_session)
    target_id = make_user(db_session)
    api = api_client(client, db_session, platform_admins=str(admin_id))
    admin_token = make_token(db_session, admin_id)
    grant = api.post(
        f"/api/v1/admin/users/{target_id}/season-pass/grant",
        headers=bearer(admin_token),
        json={"reason": "liberar rede para teste"},
    )
    assert grant.status_code == 200, grant.text

    venue, space = add_venue(db_session, name="Arena Passe")
    when = datetime.now(UTC) - timedelta(hours=2)
    for _ in range(5):
        add_activity(db_session, venue, space, when=when, seats=10, filled=6)

    token = make_token(db_session, target_id)
    response = api.get("/api/v1/network/summary", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["available"] is True
    pass_only = body["pass_only"]
    assert pass_only["available"] is True
    assert pass_only["reason"] is None
    assert pass_only["density"]
    assert pass_only["density"][0]["court_name"] == "Quadra Arena Passe"
    assert pass_only["density"][0]["matches"] == 5
    assert pass_only["density"][0]["level"] == "média"
    assert pass_only["strongest_courts"][0]["name"] == "Quadra Arena Passe"
    occupancy = pass_only["occupancy"][0]
    assert occupancy["bookings"] == 5
    assert occupancy["seats"] == 50
    assert occupancy["filled_seats"] == 30
    assert occupancy["occupancy_rate"] == 0.6
    assert not (FORBIDDEN_KEYS & collected_keys(body))


def test_insufficient_sample_returns_reason_instead_of_zero(
    client: TestClient, db_session: Session
) -> None:
    seed_catalog_v2(db_session)
    admin_id = make_user(db_session)
    target_id = make_user(db_session)
    api = api_client(client, db_session, platform_admins=str(admin_id))
    admin_token = make_token(db_session, admin_id)
    grant = api.post(
        f"/api/v1/admin/users/{target_id}/season-pass/grant",
        headers=bearer(admin_token),
        json={"reason": "teste de amostra mínima"},
    )
    assert grant.status_code == 200, grant.text

    venue, space = add_venue(db_session, name="Arena Vazia")
    when = datetime.now(UTC) - timedelta(hours=1)
    for _ in range(2):
        add_activity(db_session, venue, space, when=when)

    token = make_token(db_session, target_id)
    body = api.get("/api/v1/network/summary", headers=bearer(token)).json()
    assert body["sample_size"] == 4
    assert body["minimum_sample"] == 5
    assert body["available"] is False
    assert body["reason"] == "insufficient_sample"
    assert body["courts"] == []
    assert body["movement"] == []
    assert body["pass_only"] == {
        "available": False,
        "reason": "insufficient_sample",
        "density": None,
        "strongest_courts": None,
        "occupancy": None,
    }


def test_window_filter_changes_sample_and_rejects_other_windows(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    venue, space = add_venue(db_session)
    now = datetime.now(UTC)
    for _ in range(3):
        add_activity(db_session, venue, space, when=now - timedelta(hours=2))
    for _ in range(3):
        add_activity(db_session, venue, space, when=now - timedelta(days=10))

    week = api.get("/api/v1/network/summary", headers=bearer(token)).json()
    assert week["window_days"] == 7
    assert week["sample_size"] == 6
    assert week["courts"][0]["matches"] == 3

    month = api.get(
        "/api/v1/network/summary",
        headers=bearer(token),
        params={"window_days": 30},
    ).json()
    assert month["window_days"] == 30
    assert month["minimum_sample"] == 20
    assert month["sample_size"] == 12
    assert month["courts"] == []
    assert month["available"] is False

    invalid = api.get(
        "/api/v1/network/summary",
        headers=bearer(token),
        params={"window_days": 9},
    )
    assert invalid.status_code == 422


def test_region_filter_matches_city_or_state_without_leaking_other_courts(
    client: TestClient, db_session: Session
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    sp_venue, sp_space = add_venue(db_session, name="Arena Paulista", city="São Paulo", state="SP")
    rj_venue, rj_space = add_venue(
        db_session, name="Arena Carioca", city="Rio de Janeiro", state="RJ"
    )
    when = datetime.now(UTC) - timedelta(hours=2)
    for _ in range(5):
        add_activity(db_session, sp_venue, sp_space, when=when)
        add_activity(db_session, rj_venue, rj_space, when=when)

    by_city = api.get(
        "/api/v1/network/summary",
        headers=bearer(token),
        params={"region": "rio de janeiro"},
    ).json()
    assert [court["name"] for court in by_city["courts"]] == ["Quadra Arena Carioca"]
    assert by_city["region"] == "rio de janeiro"
    assert by_city["sample_size"] == 10

    by_state = api.get(
        "/api/v1/network/summary",
        headers=bearer(token),
        params={"region": "sp"},
    ).json()
    assert [court["name"] for court in by_state["courts"]] == ["Quadra Arena Paulista"]
    assert by_state["sample_size"] == 10

    unknown = api.get(
        "/api/v1/network/summary",
        headers=bearer(token),
        params={"region": "Salvador"},
    ).json()
    assert unknown["courts"] == []
    assert unknown["sample_size"] == 0
    assert unknown["available"] is False
    assert unknown["reason"] == "insufficient_sample"
