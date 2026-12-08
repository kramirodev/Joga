"""Catálogo de insígnias do servidor (ELOS_E_INSIGNIAS)."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.infrastructure.database.dependency import get_session
from app.modules.season.insignias import INSIGNIAS, list_player_insignias
from app.modules.season.models import Badge
from app.modules.season.service import award_badge, honored_badge, seed_current_season
from tests.helpers_results import make_token, make_user

CODES = [
    "trono",
    "estandarte",
    "cacador-de-gigantes",
    "coringa",
    "palavra-dada",
    "fundador",
    "o-honrado",
]

FIELDS = {
    "code",
    "name",
    "description",
    "criteria",
    "art_ref",
    "earned",
    "season_code",
    "equipped_slot",
    "awarded_at",
    "badge_id",
}


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def get_insignias(api: TestClient, token: str) -> list[dict[str, object]]:
    response = api.get("/api/v1/me/progress/insignias", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    return body["insignias"]


def test_new_player_receives_complete_catalog_in_fixed_order(
    api: TestClient,
    db_session: Session,
) -> None:
    user_id = make_user(db_session)

    items = get_insignias(api, make_token(db_session, user_id))

    assert [item["code"] for item in items] == CODES
    assert len(items) == len(INSIGNIAS) == 7
    for item, definition in zip(items, INSIGNIAS, strict=True):
        assert set(item) == FIELDS
        assert item["name"] == definition.name
        assert item["description"] == definition.description
        assert item["criteria"] == definition.criteria
        assert item["art_ref"] == definition.art_ref == f"insignias/{definition.code}"
        assert item["earned"] is False
        assert item["season_code"] is None
        assert item["equipped_slot"] is None
        assert item["awarded_at"] is None
        assert item["badge_id"] is None


def test_honored_badge_marks_o_honrado_with_season(api: TestClient, db_session: Session) -> None:
    season = seed_current_season(db_session)
    user_id = make_user(db_session)
    badge = honored_badge(db_session, season)
    record = award_badge(db_session, user_id=user_id, badge=badge)
    record.equipped_slot = 2
    db_session.flush()

    items = {item["code"]: item for item in get_insignias(api, make_token(db_session, user_id))}

    honored = items["o-honrado"]
    assert honored["earned"] is True
    assert honored["season_code"] == season.code
    assert honored["equipped_slot"] == 2
    assert honored["awarded_at"] is not None
    assert honored["badge_id"] == str(record.badge_id)
    assert items["trono"]["badge_id"] is None
    assert [code for code, item in items.items() if item["earned"]] == ["o-honrado"]


def test_badge_name_matches_ignoring_case_and_accents(api: TestClient, db_session: Session) -> None:
    season = seed_current_season(db_session)
    user_id = make_user(db_session)
    badge = Badge(
        code="legacy_cacador",
        name="caçador de gigantes",
        kind="season",
        season_id=season.id,
    )
    db_session.add(badge)
    db_session.flush()
    award_badge(db_session, user_id=user_id, badge=badge)

    items = {item["code"]: item for item in get_insignias(api, make_token(db_session, user_id))}

    assert items["cacador-de-gigantes"]["earned"] is True
    assert items["cacador-de-gigantes"]["season_code"] == season.code
    assert sum(1 for item in items.values() if item["earned"]) == 1


def test_response_has_no_public_honor_count(api: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)

    response = api.get("/api/v1/me/progress/insignias", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()

    assert set(body) == {"insignias"}
    assert "honors" not in body
    assert "honor_count" not in body
    assert all(set(item) == FIELDS for item in body["insignias"])
    assert all(not any("count" in key for key in item) for item in body["insignias"])


def test_requires_authentication(api: TestClient) -> None:
    response = api.get("/api/v1/me/progress/insignias")
    assert response.status_code == 401


def test_catalog_needs_one_select(db_session: Session) -> None:
    user_id = make_user(db_session)
    statements: list[str] = []

    def record(_conn: object, _cursor: object, statement: str, *args: object) -> None:
        statements.append(statement)

    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        list_player_insignias(db_session, user_id)
    finally:
        event.remove(engine, "before_cursor_execute", record)

    assert len([item for item in statements if item.lstrip().upper().startswith("SELECT")]) == 1
