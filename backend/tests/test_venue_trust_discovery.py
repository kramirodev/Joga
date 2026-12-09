"""Descoberta e matchmaking usando o índice de confiabilidade (ADR 0090).

Cobre a agregação derivada do estabelecimento, o corte de descoberta com
alternativa aditiva, a preservação do link direto e o desempate suave no
matchmaking. O número do score nunca aparece em payload público.
"""

from __future__ import annotations

import uuid
from datetime import time, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.modules.closed_lobbies.service import ClosedLobbyService
from app.modules.organizations.models import OrganizationVenue
from app.modules.pricing.service import resolve_band
from app.modules.profile.models import SportFormat
from app.modules.venue_trust.aggregation import (
    DISCOVERY_CUTOFF_SCORE,
    SpaceTrustSample,
    aggregate_venue_trust,
    is_discoverable,
)
from app.modules.venue_trust.scoring import (
    BASE_SCORE,
    BOOKING_COMPLETED_CLEAN,
    VENUE_CANCEL_AFTER_CONFIRMATION,
)
from app.modules.venue_trust.service import VenueTrustService
from app.modules.venues.models import VenueAvailability, VenueSpace, VenueSport
from tests.test_bookings_api import START, api_client, bearer
from tests.test_closed_lobby_queue_api import make_closed_lobby
from tests.test_ticket_settlement import setup_context


def api_with_flag(
    client: TestClient,
    db_session: Session,
    *,
    enabled: bool,
) -> TestClient:
    """Cliente de teste com a flag de enforcement explicitamente resolvida."""

    api = api_client(client, db_session)
    settings = Settings(
        _env_file=None,
        venue_trust_enforcement_enabled=enabled,
    )
    client.app.dependency_overrides[get_settings] = lambda: settings
    return api


def add_venue_spaces(
    db_session: Session,
    context: dict,
    *,
    name: str,
    sport_id: UUID,
    count: int,
) -> tuple[OrganizationVenue, list[VenueSpace]]:
    """Cria um estabelecimento reservável com ``count`` quadras ativas."""

    venue = OrganizationVenue(
        organization_id=context["organization"].id,
        name=name,
        timezone="UTC",
    )
    db_session.add(venue)
    db_session.flush()
    spaces: list[VenueSpace] = []
    for index in range(count):
        space = VenueSpace(
            organization_venue_id=venue.id,
            name=f"{name} Quadra {index + 1}",
        )
        db_session.add(space)
        db_session.flush()
        db_session.add(VenueSport(venue_space_id=space.id, sport_id=sport_id))
        db_session.add(
            VenueAvailability(
                venue_space_id=space.id,
                weekday=START.isoweekday(),
                start_time=time(17, 0),
                end_time=time(23, 0),
                price_cents=12_000,
                slot_minutes=60,
                band_id=resolve_band(db_session, 12_000).id,
            )
        )
        spaces.append(space)
    db_session.flush()
    return venue, spaces


def record_events(
    db_session: Session,
    context: dict,
    spaces: list[VenueSpace],
    *,
    event_type: str,
    per_space: int,
) -> None:
    """Grava eventos reais por quadra; a conta derivada é reconstruída."""

    service = VenueTrustService(db_session)
    for space in spaces:
        for _ in range(per_space):
            service.record_event(
                venue_space_id=space.id,
                organization_id=context["organization"].id,
                event_type=event_type,
                booking_id=uuid.uuid4(),
            )
    db_session.flush()


def venue_names(api: TestClient, token: str, **params: object) -> tuple[list[str], dict]:
    response = api.get(
        "/api/v1/discovery/bookable-venues",
        headers=bearer(token),
        params=params,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    return [item["name"] for item in body["venues"]], body


def test_venue_aggregation_requires_three_spaces_and_shrinks_to_network() -> None:
    enough = [
        SpaceTrustSample(space_id=uuid.uuid4(), score=20.0, qualifying_events=3) for _ in range(3)
    ]
    result = aggregate_venue_trust(enough, network_score=BASE_SCORE)
    assert result.has_own_score is True
    assert result.qualifying_spaces == 3
    assert result.qualifying_events == 9
    # (9 * 20 + 1 * 70) / (9 + 1) = 25.
    assert result.score == 25.0
    assert is_discoverable(result) is False

    short = enough[:2]
    partial = aggregate_venue_trust(short, network_score=BASE_SCORE)
    assert partial.has_own_score is False
    assert partial.qualifying_spaces == 2
    # Amostra curta não é score próprio nem motivo para esconder.
    assert is_discoverable(partial) is True
    assert is_discoverable(None) is True


def test_flag_off_keeps_old_discovery_and_matchmaking_order(
    client: TestClient,
    db_session: Session,
) -> None:
    """Default desligado: nenhum corte e nenhuma reordenação por score."""

    assert Settings.model_fields["venue_trust_enforcement_enabled"].default is False
    api = api_client(client, db_session)
    context = setup_context(db_session)
    sport_format = db_session.get(SportFormat, context["lobby"].format_id)
    assert sport_format is not None
    low_venue, low_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Baixa",
        sport_id=sport_format.sport_id,
        count=3,
    )
    high_venue, high_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Alta",
        sport_id=sport_format.sport_id,
        count=1,
    )
    record_events(
        db_session,
        context,
        low_spaces,
        event_type=VENUE_CANCEL_AFTER_CONFIRMATION,
        per_space=6,
    )
    record_events(
        db_session,
        context,
        high_spaces,
        event_type=BOOKING_COMPLETED_CLEAN,
        per_space=3,
    )

    start = START + timedelta(days=4)
    make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start,
    )
    make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start,
    )
    db_session.flush()
    # A ordem antiga é a de ``suggestions`` (horário, id). Colocamos a quadra
    # de score baixo na primeira posição para que uma reordenação por score
    # seja detectável, não apenas coincidente.
    window = {
        "format_id": sport_format.id,
        "starts_after": start - timedelta(minutes=1),
        "starts_before": start + timedelta(minutes=1),
    }
    old_order = ClosedLobbyService(db_session).suggestions(**window)
    assert len(old_order) == 2
    old_order[0].venue_id = low_venue.id
    old_order[0].space_id = low_spaces[0].id
    old_order[1].venue_id = high_venue.id
    old_order[1].space_id = high_spaces[0].id
    db_session.commit()

    names, _ = venue_names(api, context["tokens"][0])
    assert "Arena Baixa" in names
    with_cut, _ = venue_names(api, context["tokens"][0], include_below_cut="true")
    assert with_cut == names

    response = api.get(
        "/api/v1/matchmaking/lobby-suggestions",
        headers=bearer(context["tokens"][0]),
        params={
            "format_id": str(sport_format.id),
            "starts_after": (start - timedelta(minutes=1)).isoformat(),
            "starts_before": (start + timedelta(minutes=1)).isoformat(),
        },
    )
    assert response.status_code == 200, response.text
    returned = [item["id"] for item in response.json()]
    assert returned == [str(old_order[0].id), str(old_order[1].id)]


def test_flag_on_low_trust_venue_leaves_default_listing_but_direct_link_still_works(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_with_flag(client, db_session, enabled=True)
    context = setup_context(db_session)
    sport_format = db_session.get(SportFormat, context["lobby"].format_id)
    assert sport_format is not None
    low_venue, low_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Baixa",
        sport_id=sport_format.sport_id,
        count=3,
    )
    record_events(
        db_session,
        context,
        low_spaces,
        event_type=VENUE_CANCEL_AFTER_CONFIRMATION,
        per_space=6,
    )
    db_session.commit()

    names, body = venue_names(api, context["tokens"][0])
    assert "Arena Baixa" not in names
    assert body["total"] == len(names)

    included, included_body = venue_names(
        api,
        context["tokens"][0],
        include_below_cut="true",
    )
    assert "Arena Baixa" in included
    assert set(included) == {"Arena Centro", "Arena Baixa"}
    assert included_body["total"] == 2
    assert set(included_body) == {"venues", "total", "page", "page_size"}

    card = next(item for item in included_body["venues"] if item["name"] == "Arena Baixa")
    assert all("score" not in key and "trust" not in key for key in card)

    # Link direto e detalhe continuam funcionando sem consultar o corte.
    detail = api.get(
        f"/api/v1/discovery/bookable-venues/{low_venue.id}",
        headers=bearer(context["tokens"][0]),
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["name"] == "Arena Baixa"
    assert all("score" not in key and "trust" not in key for key in detail.json())


def test_flag_on_high_trust_venue_stays_listed_and_short_sample_is_not_hidden(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_with_flag(client, db_session, enabled=True)
    context = setup_context(db_session)
    sport_format = db_session.get(SportFormat, context["lobby"].format_id)
    assert sport_format is not None
    _, good_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Alta",
        sport_id=sport_format.sport_id,
        count=3,
    )
    record_events(
        db_session,
        context,
        good_spaces,
        event_type=BOOKING_COMPLETED_CLEAN,
        per_space=3,
    )
    short_venue, short_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Amostra Curta",
        sport_id=sport_format.sport_id,
        count=2,
    )
    record_events(
        db_session,
        context,
        short_spaces,
        event_type=VENUE_CANCEL_AFTER_CONFIRMATION,
        per_space=6,
    )
    db_session.commit()

    names, _ = venue_names(api, context["tokens"][0])
    assert "Arena Alta" in names
    assert "Arena Amostra Curta" in names
    assert "Arena Centro" in names

    detail = api.get(
        f"/api/v1/discovery/bookable-venues/{short_venue.id}",
        headers=bearer(context["tokens"][0]),
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["name"] == "Arena Amostra Curta"
    assert all("score" not in key and "trust" not in key for key in detail.json())

    # A agregação não promove a amostra curta a score próprio.
    trust = VenueTrustService(db_session)
    short_score = trust.venue_scores([short_venue.id])[short_venue.id]
    assert short_score.has_own_score is False
    assert short_score.score < DISCOVERY_CUTOFF_SCORE


def test_flag_on_matchmaking_uses_trust_only_as_tiebreak_and_never_excludes(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_with_flag(client, db_session, enabled=True)
    context = setup_context(db_session)
    sport_format = db_session.get(SportFormat, context["lobby"].format_id)
    assert sport_format is not None

    high_venue, high_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Confiável",
        sport_id=sport_format.sport_id,
        count=1,
    )
    low_venue, low_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Instável",
        sport_id=sport_format.sport_id,
        count=1,
    )
    record_events(
        db_session,
        context,
        high_spaces,
        event_type=BOOKING_COMPLETED_CLEAN,
        per_space=3,
    )
    record_events(
        db_session,
        context,
        low_spaces,
        event_type=VENUE_CANCEL_AFTER_CONFIRMATION,
        per_space=6,
    )

    start = START + timedelta(days=5)
    high = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start,
    )
    low = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start,
    )
    hidden = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start,
        queue_join_mode="CLOSED",
    )
    high.venue_id = high_venue.id
    high.space_id = high_spaces[0].id
    low.venue_id = low_venue.id
    low.space_id = low_spaces[0].id
    hidden.venue_id = high_venue.id
    hidden.space_id = high_spaces[0].id
    db_session.commit()

    response = api.get(
        "/api/v1/matchmaking/lobby-suggestions",
        headers=bearer(context["tokens"][0]),
        params={
            "format_id": str(sport_format.id),
            "starts_after": (start - timedelta(minutes=1)).isoformat(),
            "starts_before": (start + timedelta(minutes=1)).isoformat(),
        },
    )
    assert response.status_code == 200, response.text
    items = response.json()
    returned = [item["id"] for item in items]
    assert str(low.id) in returned
    assert str(high.id) in returned
    assert str(hidden.id) not in returned
    assert returned.index(str(high.id)) < returned.index(str(low.id))
    assert all("score" not in key and "trust" not in key for item in items for key in item)


def test_flag_on_matchmaking_schedule_still_beats_trust_as_hard_order(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_with_flag(client, db_session, enabled=True)
    context = setup_context(db_session)
    sport_format = db_session.get(SportFormat, context["lobby"].format_id)
    assert sport_format is not None
    high_venue, high_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Confiável",
        sport_id=sport_format.sport_id,
        count=1,
    )
    low_venue, low_spaces = add_venue_spaces(
        db_session,
        context,
        name="Arena Instável",
        sport_id=sport_format.sport_id,
        count=1,
    )
    record_events(
        db_session,
        context,
        high_spaces,
        event_type=BOOKING_COMPLETED_CLEAN,
        per_space=3,
    )
    record_events(
        db_session,
        context,
        low_spaces,
        event_type=VENUE_CANCEL_AFTER_CONFIRMATION,
        per_space=6,
    )

    start = START + timedelta(days=6)
    early_low = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start,
    )
    later_high = make_closed_lobby(
        db_session,
        sport_format,
        owner_id=context["users"][0],
        start=start + timedelta(hours=2),
    )
    early_low.venue_id = low_venue.id
    early_low.space_id = low_spaces[0].id
    later_high.venue_id = high_venue.id
    later_high.space_id = high_spaces[0].id
    db_session.commit()

    response = api.get(
        "/api/v1/matchmaking/lobby-suggestions",
        headers=bearer(context["tokens"][0]),
        params={
            "format_id": str(sport_format.id),
            "starts_after": (start - timedelta(minutes=1)).isoformat(),
            "starts_before": (start + timedelta(hours=3)).isoformat(),
        },
    )
    assert response.status_code == 200, response.text
    returned = [item["id"] for item in response.json()]
    assert returned.index(str(early_low.id)) < returned.index(str(later_high.id))
