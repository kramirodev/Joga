"""Upload de avatar com moderação automática e storage de objetos."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from io import BytesIO

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.avatar import get_avatar_moderator
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.avatar.models import UserAvatar
from app.modules.avatar.moderation import (
    AvatarModerationUnavailable,
    AvatarRejected,
    AzureContentSafetyModerator,
    evaluate_categories,
)
from app.modules.avatar.storage import get_avatar_storage
from app.modules.identity.models import AuditLog, User
from app.modules.identity.sessions import SessionService
from app.modules.venues.storage import (
    LocalPhotoStorage,
    PhotoNotFound,
    PhotoStorageError,
    SupabasePhotoStorage,
)
from tests.test_avatar_instagram import image_bytes

BASE = "/api/v1/me/avatar"
AZURE_ENDPOINT = "https://joga-test.cognitiveservices.azure.com"


@dataclass
class UploadApi:
    client: TestClient
    session: Session
    settings: Settings
    storage: LocalPhotoStorage
    tmp_path: object

    def user(self) -> tuple[uuid.UUID, str]:
        return make_user_with_tokens(self.session, self.settings)


@dataclass
class RecordingModerator:
    error: Exception | None = None
    calls: list[bytes] = field(default_factory=list)

    def review(self, image: bytes) -> None:
        self.calls.append(image)
        if self.error is not None:
            raise self.error


def upload_settings(
    tmp_path: object,
    *,
    enabled: bool = True,
    cooldown_days: int = 5,
) -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        avatar_upload_enabled=enabled,
        avatar_change_cooldown_days=cooldown_days,
        azure_content_safety_endpoint=AZURE_ENDPOINT,
        azure_content_safety_key="test-azure-key",
        media_root=str(tmp_path),
    )


def make_user_with_tokens(session: Session, settings: Settings) -> tuple[uuid.UUID, str]:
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


def files(image: bytes, name: str = "avatar.png") -> dict[str, tuple[str, bytes, str]]:
    return {"file": (name, image, "image/png")}


def moderation_moderator(
    handler: Callable[[httpx.Request], httpx.Response],
    *,
    sexual_threshold: int = 2,
    violence_threshold: int = 4,
) -> AzureContentSafetyModerator:
    return AzureContentSafetyModerator(
        endpoint=AZURE_ENDPOINT,
        subscription_key="test-azure-key",
        sexual_threshold=sexual_threshold,
        violence_threshold=violence_threshold,
        transport=httpx.MockTransport(handler),
    )


def allow_all(request: httpx.Request) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "categoriesAnalysis": [
                {"category": "Sexual", "severity": 0},
                {"category": "Violence", "severity": 0},
            ]
        },
    )


@pytest.fixture
def upload_api(
    client: TestClient,
    db_session: Session,
    tmp_path,
) -> Iterator[UploadApi]:  # noqa: ANN001
    settings = upload_settings(tmp_path)
    storage = LocalPhotoStorage(tmp_path)

    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: settings
    client.app.dependency_overrides[get_avatar_storage] = lambda: storage
    client.app.dependency_overrides[get_avatar_moderator] = lambda: moderation_moderator(allow_all)
    yield UploadApi(client, db_session, settings, storage, tmp_path)


def test_upload_reencodes_strips_exif_and_serves_internal_url(upload_api: UploadApi) -> None:
    api = upload_api
    user_id, token = api.user()
    exif = Image.Exif()
    exif[271] = "TestCamera"
    raw = image_bytes(image_format="JPEG", size=(900, 600), exif=exif)

    response = api.client.post(BASE, files=files(raw), headers=bearer(token))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["source"] == "upload"
    assert body["avatar_url"] == f"/api/v1/users/{user_id}/avatar/content"
    assert body["width"] == 512 and body["height"] == 512

    row = api.session.get(UserAvatar, user_id)
    assert row is not None
    assert row.source == "upload"
    assert row.storage_key is not None
    assert row.content_type == "image/jpeg"
    assert row.width == 512 and row.height == 512

    stored = api.storage.read(row.storage_key)
    assert body["size_bytes"] == len(stored)
    with Image.open(BytesIO(stored)) as image:
        assert image.format == "JPEG"
        assert image.size == (512, 512)
        assert len(image.getexif()) == 0

    metadata = api.client.get(BASE, headers=bearer(token))
    assert metadata.status_code == 200
    assert metadata.json()["source"] == "upload"
    assert metadata.json()["width"] == 512

    content = api.client.get(f"/api/v1/users/{user_id}/avatar/content", headers=bearer(token))
    assert content.status_code == 200
    assert content.headers["content-type"] == "image/jpeg"
    assert content.content == stored

    assert api.client.post(BASE, files=files(raw)).status_code == 401

    audits = api.session.scalars(
        select(AuditLog).where(
            AuditLog.actor_user_id == user_id,
            AuditLog.action == "avatar.upload",
        )
    ).all()
    assert any((event.details or {}).get("outcome") == "success" for event in audits)


@pytest.mark.parametrize(
    ("sexual", "violence", "approved"),
    [
        (0, 0, True),
        (1, 3, True),
        (2, 0, False),
        (0, 4, False),
        (6, 6, False),
    ],
)
def test_threshold_boundaries(sexual: int, violence: int, approved: bool) -> None:
    categories = [
        {"category": "Sexual", "severity": sexual},
        {"category": "Violence", "severity": violence},
    ]
    if approved:
        evaluate_categories(categories, sexual_threshold=2, violence_threshold=4)
    else:
        with pytest.raises(AvatarRejected):
            evaluate_categories(categories, sexual_threshold=2, violence_threshold=4)


@pytest.mark.parametrize(
    ("sexual", "violence"),
    [(2, 0), (0, 4)],
)
def test_rejection_does_not_persist_anything(
    upload_api: UploadApi, sexual: int, violence: int
) -> None:
    api = upload_api
    _, token = api.user()

    def reject(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "categoriesAnalysis": [
                    {"category": "Sexual", "severity": sexual},
                    {"category": "Violence", "severity": violence},
                ]
            },
        )

    api.client.app.dependency_overrides[get_avatar_moderator] = lambda: moderation_moderator(reject)

    response = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "avatar_rejected"
    assert api.client.get(BASE, headers=bearer(token)).json()["source"] is None
    assert list(api.storage.root.glob("*.jpg")) == []


def test_azure_unavailable_fails_closed(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()

    def unavailable(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "down"})

    api.client.app.dependency_overrides[get_avatar_moderator] = lambda: moderation_moderator(
        unavailable
    )

    response = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "avatar_moderation_unavailable"
    assert list(api.storage.root.glob("*.jpg")) == []


def test_azure_transport_error_fails_closed(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()

    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("sem rede", request=request)

    api.client.app.dependency_overrides[get_avatar_moderator] = lambda: moderation_moderator(broken)

    response = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "avatar_moderation_unavailable"


def test_incomplete_moderation_response_fails_closed(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()

    def incomplete(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"categoriesAnalysis": [{"category": "Sexual", "severity": 0}]},
        )

    api.client.app.dependency_overrides[get_avatar_moderator] = lambda: moderation_moderator(
        incomplete
    )

    response = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "avatar_moderation_unavailable"


def test_flag_off_rejects_without_reading_or_moderating(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()
    moderator = RecordingModerator()
    api.client.app.dependency_overrides[get_settings] = lambda: upload_settings(
        api.tmp_path, enabled=False
    )
    api.client.app.dependency_overrides[get_avatar_moderator] = lambda: moderator

    response = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "avatar_upload_disabled"
    assert moderator.calls == []


def test_invalid_file_returns_stable_code(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()

    response = api.client.post(
        BASE,
        files=files(b"not-an-image"),
        headers=bearer(token),
    )

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_avatar_image"
    assert list(api.storage.root.glob("*.jpg")) == []


def test_oversized_file_returns_stable_code(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()
    oversized = b"\xff\xd8\xff" + b"0" * api.settings.avatar_upload_max_bytes

    response = api.client.post(BASE, files=files(oversized), headers=bearer(token))

    # ``payload_too_large`` seria o teto global do middleware; o upload deve
    # chegar à rota e responder o código próprio.
    assert response.status_code == 413
    assert response.json()["detail"]["code"] == "avatar_too_large"


def test_replacing_avatar_deletes_previous_object(upload_api: UploadApi) -> None:
    api = upload_api
    user_id, token = api.user()
    # A troca imediata é justamente o comportamento sob teste; o cooldown tem
    # cobertura própria e aqui é desligado.
    api.client.app.dependency_overrides[get_settings] = lambda: upload_settings(
        api.tmp_path, cooldown_days=0
    )

    first = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))
    assert first.status_code == 200, first.text
    first_row = api.session.get(UserAvatar, user_id)
    assert first_row is not None and first_row.storage_key is not None
    old_key = first_row.storage_key
    assert api.storage.read(old_key)

    second = api.client.post(
        BASE,
        files=files(image_bytes(size=(600, 900))),
        headers=bearer(token),
    )
    assert second.status_code == 200, second.text

    api.session.refresh(first_row)
    assert first_row.storage_key != old_key
    with pytest.raises(PhotoNotFound):
        api.storage.read(old_key)
    assert api.storage.read(first_row.storage_key)


def test_second_upload_within_cooldown_is_rejected_before_processing(
    upload_api: UploadApi,
) -> None:
    api = upload_api
    user_id, token = api.user()

    first = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))
    assert first.status_code == 200, first.text
    row = api.session.get(UserAvatar, user_id)
    assert row is not None and row.storage_key is not None
    stored = sorted(api.storage.root.glob("*.jpg"))

    moderator = RecordingModerator()
    api.client.app.dependency_overrides[get_avatar_moderator] = lambda: moderator

    before = datetime.now(UTC)
    # Bytes inválidos: se a decodificação acontecesse antes do cooldown, o
    # código seria ``invalid_avatar_image``.
    response = api.client.post(BASE, files=files(b"not-an-image"), headers=bearer(token))

    assert response.status_code == 429
    detail = response.json()["detail"]
    assert detail["code"] == "avatar_change_cooldown"
    retry_at = datetime.fromisoformat(detail["retry_at"])
    assert retry_at.tzinfo is not None
    assert retry_at > before
    assert retry_at <= before + timedelta(days=5, seconds=5)
    retry_after = int(response.headers["retry-after"])
    assert 0 < retry_after <= 5 * 86400

    # Nada foi decodificado, moderado ou gravado.
    assert moderator.calls == []
    assert sorted(api.storage.root.glob("*.jpg")) == stored
    api.session.refresh(row)
    assert row.storage_key is not None
    assert api.client.get(BASE, headers=bearer(token)).json()["source"] == "upload"


def test_upload_allowed_after_cooldown(upload_api: UploadApi) -> None:
    api = upload_api
    user_id, token = api.user()

    first = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))
    assert first.status_code == 200, first.text
    row = api.session.get(UserAvatar, user_id)
    assert row is not None

    row.updated_at = datetime.now(UTC) - timedelta(days=6)
    api.session.commit()

    second = api.client.post(
        BASE,
        files=files(image_bytes(size=(600, 900))),
        headers=bearer(token),
    )
    assert second.status_code == 200, second.text


def test_zero_cooldown_disables_rule(upload_api: UploadApi) -> None:
    api = upload_api
    _, token = api.user()
    api.client.app.dependency_overrides[get_settings] = lambda: upload_settings(
        api.tmp_path, cooldown_days=0
    )

    first = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))
    assert first.status_code == 200, first.text
    second = api.client.post(BASE, files=files(image_bytes(size=(600, 900))), headers=bearer(token))
    assert second.status_code == 200, second.text


def test_row_without_stored_photo_is_always_allowed(upload_api: UploadApi) -> None:
    api = upload_api
    user_id, token = api.user()
    api.session.add(UserAvatar(user_id=user_id, source="preset", updated_at=datetime.now(UTC)))
    api.session.commit()

    response = api.client.post(BASE, files=files(image_bytes()), headers=bearer(token))

    assert response.status_code == 200, response.text
    row = api.session.get(UserAvatar, user_id)
    assert row is not None
    assert row.source == "upload"
    assert row.storage_key is not None


def test_moderation_errors_are_explicit() -> None:
    assert AvatarRejected.code == "avatar_rejected"
    assert AvatarModerationUnavailable.code == "avatar_moderation_unavailable"


def test_supabase_storage_round_trip_with_expected_headers() -> None:
    calls: list[httpx.Request] = []
    payload = b"\xff\xd8\xffpayload"

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.method == "PUT":
            return httpx.Response(200, json={"Key": "x"})
        if request.method == "GET":
            return httpx.Response(200, content=payload)
        return httpx.Response(200, json={})

    storage = SupabasePhotoStorage(
        base_url="https://project.supabase.co/",
        bucket="avatars",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )

    key = storage.save(payload)
    assert len(key) == 36 and key.endswith(".jpg")
    put = calls[-1]
    assert put.method == "PUT"
    assert str(put.url) == f"https://project.supabase.co/storage/v1/object/avatars/{key}"
    assert put.headers["authorization"] == "Bearer service-role-secret"
    assert put.headers["content-type"] == "image/jpeg"
    assert put.content == payload

    assert storage.read(key) == payload
    get = calls[-1]
    assert get.method == "GET"
    assert get.headers["authorization"] == "Bearer service-role-secret"

    storage.delete(key)
    delete = calls[-1]
    assert delete.method == "DELETE"
    assert str(delete.url) == f"https://project.supabase.co/storage/v1/object/avatars/{key}"
    assert delete.headers["authorization"] == "Bearer service-role-secret"


def test_supabase_storage_maps_missing_and_failure() -> None:
    def missing(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404)

    storage = SupabasePhotoStorage(
        base_url="https://project.supabase.co",
        bucket="avatars",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(missing),
    )
    key = "a" * 32 + ".jpg"
    with pytest.raises(PhotoNotFound):
        storage.read(key)
    # Remover objeto ausente é idempotente.
    storage.delete(key)

    def refused(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500)

    failing = SupabasePhotoStorage(
        base_url="https://project.supabase.co",
        bucket="avatars",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(refused),
    )
    with pytest.raises(PhotoStorageError):
        failing.save(b"data")
    with pytest.raises(PhotoStorageError):
        failing.read(key)
    with pytest.raises(PhotoStorageError):
        failing.delete(key)


def test_supabase_storage_rejects_bad_key_and_config() -> None:
    storage = SupabasePhotoStorage(
        base_url="https://project.supabase.co",
        bucket="avatars",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(lambda request: httpx.Response(200)),
    )
    with pytest.raises(PhotoStorageError):
        storage.read("../escape.jpg")
    with pytest.raises(PhotoStorageError):
        SupabasePhotoStorage(
            base_url="http://project.supabase.co",
            bucket="avatars",
            service_role_key="service-role-secret",
        )
    with pytest.raises(PhotoStorageError):
        SupabasePhotoStorage(
            base_url="https://project.supabase.co",
            bucket="../avatars",
            service_role_key="service-role-secret",
        )


def test_upload_enabled_requires_azure_configuration() -> None:
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Settings(_env_file=None, environment="test", avatar_upload_enabled=True)
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            environment="test",
            avatar_upload_enabled=True,
            azure_content_safety_endpoint=AZURE_ENDPOINT,
        )
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            environment="test",
            avatar_storage="supabase",
        )
