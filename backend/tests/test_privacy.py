"""LGPD e banimento anti-fuga (ADR 0091)."""

from __future__ import annotations

import uuid
from datetime import time

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_PHONE_HASH_SECRET, DEFAULT_TOKEN_HASH_SECRET
from app.modules.email.models import UserEmail
from app.modules.email.sender import FakeSender
from app.modules.identity.clock import utcnow
from app.modules.identity.models import (
    AuditLog,
    PasskeyCredential,
    User,
    UserPassword,
    UserPhone,
)
from app.modules.identity.models import (
    Session as SessionRecord,
)
from app.modules.identity.phone import hash_phone
from app.modules.identity.sessions import SessionService
from app.modules.privacy.models import UserInstallationSignal, UserRestrictionTarget
from app.modules.privacy.service import PrivacyService
from app.modules.profile.models import (
    Availability,
    UserProfile,
    UserRegion,
    UserSportProfile,
)
from app.modules.referrals.service import hash_installation
from app.modules.tickets.models import TicketLot
from tests.email_helpers import PASSWORD, code_for, post_verify, seed_user_with_email
from tests.helpers_results import make_format, make_token, make_user
from tests.test_admin_users import admin_setup
from tests.test_admin_users import api_client as admin_api_client
from tests.test_bookings_api import api_client as booking_api_client
from tests.test_bookings_api import bearer


def privacy(session: Session) -> PrivacyService:
    return PrivacyService(session, secret=DEFAULT_PHONE_HASH_SECRET)


def sessions(session: Session) -> SessionService:
    return SessionService(session, DEFAULT_TOKEN_HASH_SECRET)


def ban_with_signals(
    session: Session,
    user_id: uuid.UUID,
    *,
    installation_id: str | None = None,
) -> None:
    if installation_id is not None:
        session.add(
            UserInstallationSignal(
                user_id=user_id,
                installation_hash=hash_installation(
                    installation_id,
                    DEFAULT_PHONE_HASH_SECRET,
                ),
            )
        )
        session.flush()
    privacy(session).ban_user(
        user_id,
        reason="teste de política",
        note=None,
        expires_at=None,
        sessions=sessions(session),
        actor_user_id=user_id,
    )
    session.commit()


def test_delete_account_clears_personal_data_and_keeps_history(
    client: TestClient,
    db_session: Session,
) -> None:
    api = booking_api_client(client, db_session)
    user_id = make_user(db_session, available=False)
    _, sport_format = make_format(db_session)
    db_session.add(UserProfile(user_id=user_id, display_name="Ana", bio="Bio"))
    db_session.add(
        UserEmail(
            user_id=user_id,
            email_normalized="ana@example.com",
            verified_at=utcnow(),
            is_primary=True,
        )
    )
    db_session.add(
        UserPhone(
            user_id=user_id,
            phone_hash=hash_phone("+5511987654321", DEFAULT_PHONE_HASH_SECRET),
            is_primary=True,
            verified_at=utcnow(),
        )
    )
    db_session.add(
        UserPassword(
            user_id=user_id,
            password_hash="not-a-real-hash",
            password_changed_at=utcnow(),
        )
    )
    db_session.add(
        PasskeyCredential(
            user_id=user_id,
            credential_id="credential-1",
            public_key=b"public-key",
        )
    )
    db_session.add(
        UserSportProfile(
            user_id=user_id,
            format_id=sport_format.id,
            level="intermediate",
            court_preference="ANY",
        )
    )
    db_session.add(
        Availability(
            user_id=user_id,
            weekday=2,
            start_time=time(18, 0),
            end_time=time(22, 0),
            timezone="America/Sao_Paulo",
        )
    )
    db_session.add(
        UserRegion(
            user_id=user_id,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=10,
            center_lat=-23.55,
            center_lng=-46.63,
            updated_at=utcnow(),
        )
    )
    db_session.add(
        UserInstallationSignal(
            user_id=user_id,
            installation_hash=hash_installation("installation-1", DEFAULT_PHONE_HASH_SECRET),
        )
    )
    ticket_lot = TicketLot(
        user_id=user_id,
        source="admin",
        original_amount=4,
        remaining=4,
        created_at=utcnow(),
    )
    db_session.add(ticket_lot)
    db_session.commit()
    token = make_token(db_session, user_id)

    response = api.post(
        "/api/v1/me/privacy/delete",
        headers=bearer(token),
        json={"confirm": "APAGAR"},
    )

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "deleted"
    user = db_session.get(User, user_id)
    assert user is not None
    assert user.status == "deleted"
    assert user.email is None
    profile = db_session.get(UserProfile, user_id)
    assert profile is not None
    assert profile.display_name is None
    assert profile.bio is None

    for model in (UserEmail, UserPhone, UserPassword, PasskeyCredential, UserSportProfile):
        assert db_session.scalar(select(func.count()).select_from(model)) == 0
    assert db_session.scalar(select(func.count()).select_from(Availability)) == 0
    assert db_session.get(UserRegion, user_id) is None
    assert db_session.scalar(select(func.count()).select_from(TicketLot)) == 1
    assert db_session.scalar(select(func.count()).select_from(UserInstallationSignal)) == 1
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(SessionRecord)
            .where(
                SessionRecord.user_id == user_id,
                SessionRecord.revoked_at.is_(None),
            )
        )
        == 0
    )
    action = db_session.scalar(
        select(AuditLog.action).where(
            AuditLog.resource_id == str(user_id),
            AuditLog.action == "privacy.account_deleted",
        )
    )
    assert action == "privacy.account_deleted"


def test_delete_requires_literal_confirmation(
    client: TestClient,
    db_session: Session,
) -> None:
    api = booking_api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)

    response = api.post(
        "/api/v1/me/privacy/delete",
        headers=bearer(token),
        json={"confirm": "sim"},
    )
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "invalid_confirmation"}}

    missing = api.post(
        "/api/v1/me/privacy/delete",
        headers=bearer(token),
        json={},
    )
    assert missing.status_code == 422
    assert missing.json() == {"detail": {"code": "invalid_confirmation"}}

    user = db_session.get(User, user_id)
    assert user is not None and user.status == "active"


def test_suspended_account_cannot_delete(
    client: TestClient,
    db_session: Session,
) -> None:
    api = booking_api_client(client, db_session)
    user_id = make_user(db_session)
    ban_with_signals(db_session, user_id)
    token = make_token(db_session, user_id)

    response = api.post(
        "/api/v1/me/privacy/delete",
        headers=bearer(token),
        json={"confirm": "APAGAR"},
    )

    assert response.status_code == 403
    assert response.json() == {"detail": {"code": "account_restricted"}}
    user = db_session.get(User, user_id)
    assert user is not None and user.status == "suspended"


def test_admin_ban_creates_hashed_targets_revokes_sessions_and_unban(
    client: TestClient,
    db_session: Session,
) -> None:
    admin_id, headers = admin_setup(db_session)
    api = admin_api_client(client, db_session, admin_id=admin_id)
    target, _ = seed_user_with_email(db_session, "alvo@example.com")
    db_session.add(
        UserPhone(
            user_id=target,
            phone_hash=hash_phone("+5511911112222", DEFAULT_PHONE_HASH_SECRET),
            is_primary=True,
        )
    )
    db_session.add(
        UserInstallationSignal(
            user_id=target,
            installation_hash=hash_installation("device-banned", DEFAULT_PHONE_HASH_SECRET),
        )
    )
    db_session.commit()
    target_token = make_token(db_session, target)

    player = make_user(db_session)
    denied = api.post(
        f"/api/v1/admin/users/{target}/ban",
        headers=bearer(make_token(db_session, player)),
        json={"reason": "tentativa"},
    )
    assert denied.status_code == 403

    banned = api.post(
        f"/api/v1/admin/users/{target}/ban",
        headers=headers,
        json={"reason": "fraude confirmada", "note": "nota interna"},
    )

    assert banned.status_code == 200, banned.text
    body = banned.json()
    assert body["status"] == "suspended"
    assert body["restrictions_created"] == 3
    assert body["active_restrictions"] == 3
    assert body["sessions_revoked"] >= 1
    assert target_token not in banned.text
    assert "signal_hash" not in banned.text

    targets = list(
        db_session.scalars(
            select(UserRestrictionTarget).where(UserRestrictionTarget.user_id == target)
        )
    )
    assert {item.signal_type for item in targets} == {"email", "phone", "installation"}
    assert all(item.revoked_at is None for item in targets)
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(SessionRecord)
            .where(
                SessionRecord.user_id == target,
                SessionRecord.revoked_at.is_(None),
            )
        )
        == 0
    )

    listing = api.get(f"/api/v1/admin/users/{target}/restrictions", headers=headers)
    assert listing.status_code == 200, listing.text
    assert "signal_hash" not in listing.text
    assert all(item["active"] is True for item in listing.json()["restrictions"])

    audit = api.get(f"/api/v1/admin/users/{target}/audit", headers=headers)
    assert audit.status_code == 200, audit.text
    assert "admin.user.ban" in [event["action"] for event in audit.json()["events"]]

    unbanned = api.post(
        f"/api/v1/admin/users/{target}/unban",
        headers=headers,
        json={"reason": "recurso aceito"},
    )
    assert unbanned.status_code == 200, unbanned.text
    assert unbanned.json()["status"] == "active"
    assert unbanned.json()["restrictions_revoked"] == 3

    targets = list(
        db_session.scalars(
            select(UserRestrictionTarget).where(UserRestrictionTarget.user_id == target)
        )
    )
    assert all(item.revoked_at is not None for item in targets)
    audit = api.get(f"/api/v1/admin/users/{target}/audit", headers=headers)
    assert "admin.user.unban" in [event["action"] for event in audit.json()["events"]]


def test_email_registration_is_blocked_by_email_restriction(
    email_api: TestClient,
    db_session: Session,
) -> None:
    banned_id, _ = seed_user_with_email(db_session, "bloqueado@example.com")
    ban_with_signals(db_session, banned_id)
    sender = FakeSender()
    issued, code = code_for(
        email_api,
        db_session,
        sender,
        "bloqueado@example.com",
        "registration",
    )
    verified = post_verify(email_api, issued["challenge_id"], code)
    assert verified.status_code == 200, verified.text

    response = email_api.post(
        "/api/v1/auth/email/register",
        json={
            "challenge_id": verified.json()["challenge_id"],
            "email": "bloqueado@example.com",
            "password": "SenhaSeguraBeta123",
        },
    )

    assert response.status_code == 403
    assert response.json() == {"detail": {"code": "account_restricted"}}
    assert db_session.scalar(select(func.count()).select_from(User)) == 1


def test_email_registration_is_blocked_by_installation_restriction(
    email_api: TestClient,
    db_session: Session,
) -> None:
    banned_id = make_user(db_session)
    ban_with_signals(db_session, banned_id, installation_id="device-banned")
    sender = FakeSender()
    issued, code = code_for(email_api, db_session, sender, "novo@example.com", "registration")
    verified = post_verify(email_api, issued["challenge_id"], code)
    assert verified.status_code == 200, verified.text

    response = email_api.post(
        "/api/v1/auth/email/register",
        headers={"X-Installation-Id": "device-banned"},
        json={
            "challenge_id": verified.json()["challenge_id"],
            "email": "novo@example.com",
            "password": "SenhaSeguraBeta123",
        },
    )

    assert response.status_code == 403
    assert response.json() == {"detail": {"code": "account_restricted"}}
    assert db_session.scalar(select(func.count()).select_from(User)) == 1


def test_export_returns_only_the_owner_data(
    client: TestClient,
    db_session: Session,
) -> None:
    api = booking_api_client(client, db_session)
    owner = make_user(db_session, available=False)
    other = make_user(db_session, available=False)
    _, sport_format = make_format(db_session)
    db_session.add(UserProfile(user_id=owner, display_name="Ana", bio="Bio"))
    db_session.add(
        UserEmail(
            user_id=owner,
            email_normalized="ana@example.com",
            verified_at=utcnow(),
            is_primary=True,
        )
    )
    db_session.add(
        UserEmail(
            user_id=other,
            email_normalized="terceiro@example.com",
            verified_at=utcnow(),
            is_primary=True,
        )
    )
    db_session.add(
        UserPhone(
            user_id=owner,
            phone_hash=hash_phone("+5511987654321", DEFAULT_PHONE_HASH_SECRET),
            is_primary=True,
            verified_at=utcnow(),
        )
    )
    db_session.add(
        UserSportProfile(
            user_id=owner,
            format_id=sport_format.id,
            level="intermediate",
            court_preference="ANY",
        )
    )
    db_session.add(
        Availability(
            user_id=owner,
            weekday=2,
            start_time=time(18, 0),
            end_time=time(22, 0),
            timezone="America/Sao_Paulo",
        )
    )
    db_session.add(
        UserRegion(
            user_id=owner,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=10,
            center_lat=-23.55,
            center_lng=-46.63,
            updated_at=utcnow(),
        )
    )
    owner_lot = TicketLot(
        user_id=owner,
        source="admin",
        original_amount=4,
        remaining=4,
        created_at=utcnow(),
    )
    other_lot = TicketLot(
        user_id=other,
        source="admin",
        original_amount=9,
        remaining=9,
        created_at=utcnow(),
    )
    db_session.add_all([owner_lot, other_lot])
    db_session.commit()
    token = make_token(db_session, owner)

    response = api.get("/api/v1/me/privacy/export", headers=bearer(token))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["profile"]["display_name"] == "Ana"
    assert [item["email"] for item in body["emails"]] == ["ana@example.com"]
    assert body["region"]["cep"] == "01001000"
    assert body["sports"][0]["level"] == "intermediate"
    assert [item["id"] for item in body["history"]["ticket_lots"]] == [str(owner_lot.id)]
    assert "terceiro@example.com" not in response.text
    assert str(other_lot.id) not in response.text
    assert "phone_hash" not in response.text
    assert "signal_hash" not in response.text
    assert "password_hash" not in response.text
    assert "+5511987654321" not in response.text


def test_email_login_blocked_by_installation_restriction(
    email_api: TestClient,
    db_session: Session,
) -> None:
    seed_user_with_email(db_session, "ativo@example.com", password=PASSWORD)
    banned_id = make_user(db_session)
    ban_with_signals(db_session, banned_id, installation_id="device-banned")

    response = email_api.post(
        "/api/v1/auth/email/login",
        headers={"X-Installation-Id": "device-banned"},
        json={"email": "ativo@example.com", "password": PASSWORD},
    )

    assert response.status_code == 403, response.text
    assert response.json() == {"detail": {"code": "account_restricted"}}
