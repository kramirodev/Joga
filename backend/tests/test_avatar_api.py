"""Metadados do avatar do jogador."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.infrastructure.database.dependency import get_session
from app.modules.identity.models import User
from app.modules.identity.sessions import SessionService

BASE = "/api/v1/me/avatar"


def settings_for_tokens() -> Settings:
    return Settings(_env_file=None, environment="test")


def make_user_with_tokens(session: Session) -> tuple[uuid.UUID, str]:
    settings = settings_for_tokens()
    user = User(status="active")
    session.add(user)
    session.flush()
    tokens = SessionService(
        session,
        settings.token_hash_secret.get_secret_value(),
        access_ttl_seconds=settings.access_token_ttl_seconds,
        refresh_absolute_ttl_days=settings.refresh_absolute_ttl_days,
        refresh_idle_ttl_days=settings.refresh_idle_ttl_days,
    ).issue(user.id)
    session.commit()
    return user.id, tokens.access_token


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_metadata_without_avatar_is_empty(client: TestClient, db_session: Session) -> None:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    _, token = make_user_with_tokens(db_session)

    response = client.get(BASE, headers=bearer(token))

    assert response.status_code == 200
    assert response.json() == {
        "source": None,
        "avatar_url": None,
        "width": None,
        "height": None,
        "size_bytes": None,
        "updated_at": None,
    }


def test_metadata_requires_authentication(client: TestClient) -> None:
    assert client.get(BASE).status_code == 401
