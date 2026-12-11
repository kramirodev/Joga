"""Esporte principal do perfil: escolha, leitura, fallback e default do rating."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.profile import get_cep_resolver
from app.core.config import DEFAULT_TOKEN_HASH_SECRET
from app.infrastructure.database.dependency import get_session
from app.modules.identity.models import User
from app.modules.identity.sessions import SessionService
from app.modules.profile.cep import CepLocation
from app.modules.profile.models import (
    Sport,
    SportFormat,
    UserProfile,
    UserSportProfile,
)

EARLY = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
LATE = datetime(2026, 1, 2, 12, 0, tzinfo=UTC)


class UnusedCepResolver:
    """A leitura de perfil não resolve CEP; falhar cedo evita rede no teste."""

    def resolve(self, cep: str) -> CepLocation:
        raise AssertionError("perfil não resolve CEP neste teste")


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_cep_resolver] = lambda: UnusedCepResolver()
    return client


def seed_catalog(session: Session) -> tuple[SportFormat, SportFormat]:
    futebol = Sport(slug="futebol", name="Futebol")
    volei = Sport(slug="volei", name="Vôlei")
    session.add_all([futebol, volei])
    session.flush()
    futebol_5x5 = SportFormat(
        sport_id=futebol.id,
        slug="futebol-5x5",
        name="Futebol 5x5",
        team_size=5,
        total_participants=10,
        play_minutes=50,
        break_minutes=10,
        duration_minutes=60,
        version=1,
    )
    volei_6x6 = SportFormat(
        sport_id=volei.id,
        slug="volei-6x6",
        name="Vôlei 6x6",
        team_size=6,
        total_participants=12,
        play_minutes=60,
        break_minutes=0,
        duration_minutes=60,
        version=1,
    )
    session.add_all([futebol_5x5, volei_6x6])
    session.flush()
    return futebol_5x5, volei_6x6


def make_user_and_token(session: Session) -> tuple[UUID, str]:
    user = User(status="active")
    session.add(user)
    session.flush()
    tokens = SessionService(
        session,
        DEFAULT_TOKEN_HASH_SECRET,
        access_ttl_seconds=600,
        refresh_absolute_ttl_days=30,
        refresh_idle_ttl_days=7,
    ).issue(user.id)
    session.commit()
    return user.id, tokens.access_token


def add_sport(
    session: Session,
    user_id: UUID,
    format_id: UUID,
    *,
    created_at: datetime,
) -> UserSportProfile:
    row = UserSportProfile(
        user_id=user_id,
        format_id=format_id,
        level="intermediate",
        court_preference="ANY",
        created_at=created_at,
    )
    session.add(row)
    session.flush()
    return row


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def replace_sports(api: TestClient, token: str, format_ids: list[UUID]) -> None:
    response = api.put(
        "/api/v1/me/sports",
        headers=bearer(token),
        json={
            "sports": [
                {"format_id": str(format_id), "level": "intermediate"} for format_id in format_ids
            ]
        },
    )
    assert response.status_code == 200, response.text


def main_format(api: TestClient, token: str, format_id: UUID) -> None:
    response = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(format_id)},
    )
    assert response.status_code == 200, response.text


def test_choose_main_format_exposes_labels_in_profile_and_bootstrap(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    replace_sports(api, token, [futebol.id, volei.id])

    response = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(volei.id)},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["main_format_id"] == str(volei.id)
    assert body["main_sport_slug"] == "volei"
    assert body["main_sport_name"] == "Vôlei"
    assert body["main_format_name"] == "Vôlei 6x6"
    assert db_session.get(UserProfile, user_id).main_format_id == volei.id

    read = api.get("/api/v1/me/profile", headers=bearer(token))
    assert read.status_code == 200
    assert read.json()["main_format_id"] == str(volei.id)

    bootstrap = api.get("/api/v1/me/bootstrap", headers=bearer(token))
    assert bootstrap.status_code == 200, bootstrap.text
    profile = bootstrap.json()["profile"]
    assert profile["available"] is True
    assert profile["data"]["main_format_id"] == str(volei.id)
    assert profile["data"]["main_sport_slug"] == "volei"


def test_choose_main_format_rejects_format_outside_profile(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    replace_sports(api, token, [futebol.id])

    response = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(volei.id)},
    )

    assert response.status_code == 409, response.text
    assert response.json() == {"detail": {"code": "main_format_not_in_profile"}}
    profile = db_session.get(UserProfile, user_id)
    assert profile is None or profile.main_format_id is None

    # Conta sem nenhum esporte também não pode eleger principal.
    _, no_sports_token = make_user_and_token(db_session)
    empty = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(no_sports_token),
        json={"format_id": str(futebol.id)},
    )
    assert empty.status_code == 409, empty.text
    assert empty.json() == {"detail": {"code": "main_format_not_in_profile"}}


def test_choose_main_format_rejects_unknown_and_inactive_formats(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, _ = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    replace_sports(api, token, [futebol.id])

    unknown = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(uuid.uuid4())},
    )
    assert unknown.status_code == 404, unknown.text
    assert unknown.json() == {"detail": {"code": "format_not_found"}}

    inactive = SportFormat(
        sport_id=futebol.sport_id,
        slug="futebol-7x7",
        name="Futebol 7x7",
        team_size=7,
        total_participants=14,
        play_minutes=60,
        break_minutes=0,
        duration_minutes=60,
        version=1,
        active=False,
    )
    db_session.add(inactive)
    db_session.flush()
    add_sport(db_session, user_id, inactive.id, created_at=LATE)
    db_session.commit()

    disabled = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(inactive.id)},
    )
    assert disabled.status_code == 404, disabled.text
    assert disabled.json() == {"detail": {"code": "format_not_found"}}


def test_profile_and_rating_fall_back_to_first_format_in_stable_order(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    # Ordem estável é por ``created_at``; o vôlei foi o primeiro do jogador.
    add_sport(db_session, user_id, volei.id, created_at=EARLY)
    add_sport(db_session, user_id, futebol.id, created_at=LATE)
    db_session.commit()

    profile = api.get("/api/v1/me/profile", headers=bearer(token))
    assert profile.status_code == 200
    assert profile.json()["main_format_id"] == str(volei.id)
    assert profile.json()["main_sport_slug"] == "volei"

    rating = api.get("/api/v1/ratings/me", headers=bearer(token))
    assert rating.status_code == 200, rating.text
    assert rating.json()["format_id"] == str(volei.id)

    # Repetir a leitura devolve o mesmo fallback (determinístico).
    again = api.get("/api/v1/ratings/me", headers=bearer(token))
    assert again.json()["format_id"] == str(volei.id)


def test_rating_default_uses_chosen_main_and_keeps_explicit_param(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    add_sport(db_session, user_id, futebol.id, created_at=EARLY)
    add_sport(db_session, user_id, volei.id, created_at=LATE)
    db_session.commit()
    main_format(api, token, volei.id)

    default = api.get("/api/v1/ratings/me", headers=bearer(token))
    assert default.status_code == 200, default.text
    assert default.json()["format_id"] == str(volei.id)

    explicit = api.get(
        f"/api/v1/ratings/me?format_id={futebol.id}",
        headers=bearer(token),
    )
    assert explicit.status_code == 200, explicit.text
    assert explicit.json()["format_id"] == str(futebol.id)


def test_rating_without_main_and_without_sports_requires_explicit_format(
    api: TestClient,
    db_session: Session,
) -> None:
    _, token = make_user_and_token(db_session)

    response = api.get("/api/v1/ratings/me", headers=bearer(token))

    assert response.status_code == 409, response.text
    assert response.json() == {"detail": {"code": "main_format_not_set"}}


def test_choose_main_format_is_idempotent(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    replace_sports(api, token, [futebol.id, volei.id])

    first = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(volei.id)},
    )
    second = api.put(
        "/api/v1/me/profile/main-format",
        headers=bearer(token),
        json={"format_id": str(volei.id)},
    )

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert first.json()["main_format_id"] == second.json()["main_format_id"]
    profiles = db_session.scalar(
        select(func.count()).select_from(UserProfile).where(UserProfile.user_id == user_id)
    )
    assert profiles == 1
    assert db_session.get(UserProfile, user_id).main_format_id == volei.id


def test_replacing_sports_clears_main_format_no_longer_played(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    user_id, token = make_user_and_token(db_session)
    replace_sports(api, token, [futebol.id, volei.id])
    main_format(api, token, volei.id)

    replace_sports(api, token, [futebol.id])

    profile = api.get("/api/v1/me/profile", headers=bearer(token))
    assert profile.status_code == 200
    # A escolha antiga não fica órfã: o banco limpa e a leitura cai no único
    # formato restante.
    assert profile.json()["main_format_id"] == str(futebol.id)
    assert db_session.get(UserProfile, user_id).main_format_id is None


def test_main_format_is_scoped_to_the_authenticated_user(
    api: TestClient,
    db_session: Session,
) -> None:
    futebol, volei = seed_catalog(db_session)
    first_id, first_token = make_user_and_token(db_session)
    second_id, second_token = make_user_and_token(db_session)
    for user_id in (first_id, second_id):
        add_sport(db_session, user_id, futebol.id, created_at=EARLY)
        add_sport(db_session, user_id, volei.id, created_at=LATE)
    db_session.commit()

    main_format(api, first_token, volei.id)

    first = api.get("/api/v1/me/profile", headers=bearer(first_token))
    second = api.get("/api/v1/me/profile", headers=bearer(second_token))
    assert first.json()["main_format_id"] == str(volei.id)
    assert second.json()["main_format_id"] == str(futebol.id)
    second_profile = db_session.get(UserProfile, second_id)
    assert second_profile is None or second_profile.main_format_id is None
