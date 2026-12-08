"""Equipar e desequipar insígnias do perfil (ADR 0043, contrato mobile)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.season.service import (
    award_badge,
    honored_badge,
    seed_current_season,
)
from tests.helpers_results import make_token, make_user


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def award_earned_insignia(db_session: Session, user_id: uuid.UUID) -> uuid.UUID:
    """Dá ao jogador O Honrado e devolve o ``badge_id`` que o app equipa."""

    season = seed_current_season(db_session)
    badge = honored_badge(db_session, season)
    record = award_badge(db_session, user_id=user_id, badge=badge)
    badge_id = record.badge_id
    db_session.commit()
    return badge_id


def insignias_by_code(api: TestClient, token: str) -> dict[str, dict[str, object]]:
    response = api.get("/api/v1/me/progress/insignias", headers=bearer(token))
    assert response.status_code == 200, response.text
    return {item["code"]: item for item in response.json()["insignias"]}


def badges_by_id(api: TestClient, token: str) -> dict[str, dict[str, object]]:
    response = api.get("/api/v1/me/progress/badges", headers=bearer(token))
    assert response.status_code == 200, response.text
    return {item["badge_id"]: item for item in response.json()["badges"]}


def test_earned_insignia_exposes_badge_id_that_equips(api: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    badge_id = award_earned_insignia(db_session, user_id)

    items = insignias_by_code(api, token)
    assert items["o-honrado"]["earned"] is True
    assert items["o-honrado"]["badge_id"] == str(badge_id)
    assert items["o-honrado"]["equipped_slot"] is None
    assert items["trono"]["badge_id"] is None

    equipped = api.put(
        "/api/v1/me/progress/badges/equip",
        headers=bearer(token),
        json={"badge_id": str(badge_id), "slot": 2},
    )
    assert equipped.status_code == 200, equipped.text
    assert equipped.json()["equipped_slot"] == 2

    after = insignias_by_code(api, token)
    assert after["o-honrado"]["equipped_slot"] == 2
    assert after["o-honrado"]["badge_id"] == str(badge_id)


def test_unequip_frees_slot_and_keeps_badge(api: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    badge_id = award_earned_insignia(db_session, user_id)
    api.put(
        "/api/v1/me/progress/badges/equip",
        headers=bearer(token),
        json={"badge_id": str(badge_id), "slot": 1},
    )

    response = api.delete("/api/v1/me/progress/badges/equip/1", headers=bearer(token))
    assert response.status_code == 204, response.text
    assert response.content == b""

    assert badges_by_id(api, token)[str(badge_id)]["equipped_slot"] is None
    insignia = insignias_by_code(api, token)["o-honrado"]
    assert insignia["equipped_slot"] is None
    assert insignia["badge_id"] == str(badge_id)
    assert insignia["earned"] is True


def test_unequip_empty_slot_is_idempotent(api: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)

    for _ in range(2):
        response = api.delete("/api/v1/me/progress/badges/equip/3", headers=bearer(token))
        assert response.status_code == 204, response.text

    equipped = api.delete("/api/v1/me/progress/badges/equip/1", headers=bearer(token))
    assert equipped.status_code == 204, equipped.text


def test_unequip_does_not_touch_other_players(api: TestClient, db_session: Session) -> None:
    owner_id = make_user(db_session)
    owner_token = make_token(db_session, owner_id)
    badge_id = award_earned_insignia(db_session, owner_id)
    api.put(
        "/api/v1/me/progress/badges/equip",
        headers=bearer(owner_token),
        json={"badge_id": str(badge_id), "slot": 1},
    )

    other_id = make_user(db_session)
    other_token = make_token(db_session, other_id)
    response = api.delete("/api/v1/me/progress/badges/equip/1", headers=bearer(other_token))
    assert response.status_code == 204, response.text

    assert badges_by_id(api, owner_token)[str(badge_id)]["equipped_slot"] == 1
    assert insignias_by_code(api, owner_token)["o-honrado"]["equipped_slot"] == 1
    assert all(
        item["equipped_slot"] is None for item in insignias_by_code(api, other_token).values()
    )


@pytest.mark.parametrize("slot", [0, 4, -1])
def test_unequip_slot_outside_profile_is_not_found(
    api: TestClient, db_session: Session, slot: int
) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)

    response = api.delete(f"/api/v1/me/progress/badges/equip/{slot}", headers=bearer(token))
    assert response.status_code == 404, response.text
    assert response.json()["detail"]["code"] == "slot_not_found"


def test_unequip_requires_authentication(api: TestClient) -> None:
    response = api.delete("/api/v1/me/progress/badges/equip/1")
    assert response.status_code == 401
