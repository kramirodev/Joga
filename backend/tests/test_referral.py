"""Indicação por código: código, convite, limite, crédito e expiração."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_challenge_service, get_sms_sender
from app.core.config import DEFAULT_PHONE_HASH_SECRET
from app.infrastructure.database.dependency import get_session
from app.modules.analytics.events import (
    REFERRAL_CREDIT_GRANTED,
    REFERRAL_INVITE_EXPIRED,
    REFERRAL_QUALIFIED,
    REFERRAL_REDEEMED,
)
from app.modules.analytics.models import AnalyticsEvent
from app.modules.email.models import UserEmail
from app.modules.email.sender import FakeSender
from app.modules.identity.clock import utcnow
from app.modules.identity.models import PhoneChallenge, User
from app.modules.identity.otp import OtpPolicy, PhoneChallengeService
from app.modules.identity.sms import RecordingSmsSender
from app.modules.lobby_keys.models import LobbyKey
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby
from app.modules.referrals.models import ReferralCode, ReferralInvite
from app.modules.referrals.service import (
    CODE_ALPHABET,
    InvalidReferralCode,
    ReferralAlreadyUsed,
    ReferralExpired,
    create_invite,
    ensure_code,
    expire_pending,
    grant_qualified_without_keys,
    qualify_for_finalized_match,
)
from app.modules.season.service import active_season
from tests.email_helpers import (
    PASSWORD,
    code_for,
    post_verify,
)
from tests.helpers_results import make_format, make_token, make_user

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)


@pytest.fixture
def api(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


@pytest.fixture
def phone_api(
    client: TestClient,
    db_session: Session,
    sms_sender: RecordingSmsSender,
) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_sms_sender] = lambda: sms_sender
    client.app.dependency_overrides[get_challenge_service] = lambda: PhoneChallengeService(
        db_session,
        sms_sender,
        DEFAULT_PHONE_HASH_SECRET,
        OtpPolicy(resend_cooldown_seconds=0),
    )
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def make_referrer(
    session: Session,
    *,
    now: datetime = NOW,
    install_hash: str | None = None,
) -> tuple[uuid.UUID, ReferralCode]:
    user = User(status="active")
    session.add(user)
    session.flush()
    code, _ = ensure_code(session, user.id, installation_hash=install_hash, now=now)
    session.flush()
    return user.id, code


def add_invite(
    session: Session,
    referrer_id: uuid.UUID,
    code: ReferralCode,
    *,
    now: datetime = NOW,
    install_hash: str | None = None,
) -> tuple[uuid.UUID, ReferralInvite]:
    invitee = User(status="active")
    session.add(invitee)
    session.flush()
    invite = create_invite(
        session,
        invitee_user_id=invitee.id,
        raw_code=code.code,
        invitee_installation_hash=install_hash,
        now=now,
    )
    session.flush()
    return invitee.id, invite


def make_match(
    session: Session,
    user_ids: list[uuid.UUID],
    *,
    state: str = "FINALIZED",
    participant_status: str = "checked_in",
    finalized_at: datetime | None = NOW,
) -> Match:
    _, sport_format = make_format(session, sport_slug=f"sport-{uuid.uuid4().hex[:8]}", team_size=1)
    start = NOW - timedelta(hours=2)
    end = NOW - timedelta(hours=1)
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="scheduled",
        court_preference="ANY",
        scheduled_start_at=start,
        scheduled_end_at=end,
        duration_minutes=60,
        center_lat=0,
        center_lng=0,
        radius_km=10,
        algorithm_version="v1",
    )
    session.add(lobby)
    session.flush()
    match = Match(
        lobby_id=lobby.id,
        state=state,
        scheduled_start_at=start,
        scheduled_end_at=end,
        confirmation_deadline=start - timedelta(hours=1),
        check_in_opens_at=start - timedelta(hours=1),
        check_in_deadline=start - timedelta(minutes=30),
        substitution_deadline=start - timedelta(minutes=15),
        finalized_at=finalized_at if state == "FINALIZED" else None,
    )
    session.add(match)
    session.flush()
    for index, user_id in enumerate(user_ids):
        session.add(
            MatchParticipant(
                match_id=match.id,
                user_id=user_id,
                team=1 if index % 2 == 0 else 2,
                level="beginner",
                status=participant_status,
            )
        )
    session.flush()
    return match


def add_qualified_invite(
    session: Session,
    referrer_id: uuid.UUID,
    code: ReferralCode,
    *,
    qualified_at: datetime,
    season_id: uuid.UUID | None,
    match_id: uuid.UUID,
    install_hash: str | None = None,
) -> ReferralInvite:
    invitee = User(status="active")
    session.add(invitee)
    session.flush()
    invite = ReferralInvite(
        code_id=code.id,
        referrer_user_id=referrer_id,
        invitee_user_id=invitee.id,
        invitee_installation_hash=install_hash,
        status="QUALIFIED",
        season_id=season_id,
        qualified_match_id=match_id,
        created_at=qualified_at - timedelta(days=5),
        expires_at=qualified_at + timedelta(days=85),
        qualified_at=qualified_at,
    )
    session.add(invite)
    session.flush()
    return invite


def referral_keys(session: Session, user_id: uuid.UUID) -> list[LobbyKey]:
    return list(
        session.scalars(
            select(LobbyKey).where(
                LobbyKey.user_id == user_id,
                LobbyKey.source == "referral",
            )
        )
    )


def analytics_names(session: Session) -> list[str]:
    return list(session.scalars(select(AnalyticsEvent.event_name)))


def register_with_referral(
    api: TestClient,
    session: Session,
    sender: FakeSender,
    email: str,
    *,
    referral_code: str | None,
    installation_id: str | None = None,
):
    issued, code = code_for(api, session, sender, email, "registration")
    verified = post_verify(api, issued["challenge_id"], code)
    assert verified.status_code == 200, verified.text
    headers = {"X-Installation-Id": installation_id} if installation_id else {}
    return api.post(
        "/api/v1/auth/email/register",
        headers=headers,
        json={
            "challenge_id": verified.json()["challenge_id"],
            "email": email,
            "password": PASSWORD,
            "display_name": "Jogador",
            "referral_code": referral_code,
            "installation_id": installation_id,
        },
    )


def test_code_is_unique_well_formed_and_rotates_lazily(db_session: Session) -> None:
    first_user, _ = make_referrer(db_session)
    second_user, _ = make_referrer(db_session)

    code, rotated = ensure_code(db_session, first_user, now=NOW)
    assert rotated is False
    assert len(code.code) == 8
    assert set(code.code) <= set(CODE_ALPHABET)
    assert code.expires_at - code.created_at == timedelta(days=30)
    assert code.revoked_at is None

    same, rotated = ensure_code(db_session, first_user, now=NOW + timedelta(days=1))
    assert same.id == code.id
    assert rotated is False

    replacement, rotated = ensure_code(db_session, first_user, now=NOW + timedelta(days=31))
    assert rotated is True
    assert replacement.id != code.id
    assert replacement.code != code.code
    assert db_session.get(ReferralCode, code.id).revoked_at is not None

    other, _ = ensure_code(db_session, second_user, now=NOW)
    assert other.code != replacement.code
    assert (
        db_session.scalar(
            select(func.count()).select_from(ReferralCode).where(ReferralCode.user_id == first_user)
        )
        == 2
    )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ReferralCode)
            .where(ReferralCode.user_id == first_user, ReferralCode.revoked_at.is_(None))
        )
        == 1
    )


def test_invalid_and_expired_codes_are_distinguished(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    invitee = make_user(db_session)

    with pytest.raises(InvalidReferralCode):
        create_invite(db_session, invitee_user_id=invitee, raw_code="OOOOOOOO", now=NOW)

    code.expires_at = NOW - timedelta(seconds=1)
    code.created_at = NOW - timedelta(days=31)
    db_session.flush()
    with pytest.raises(ReferralExpired):
        create_invite(db_session, invitee_user_id=invitee, raw_code=code.code, now=NOW)

    # O convite de outro usuário continua pendente; nada foi criado.
    assert db_session.scalar(select(func.count()).select_from(ReferralInvite)) == 0


def test_registration_with_valid_code_creates_pending_invite_without_keys(
    email_api: TestClient,
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session, now=utcnow())
    db_session.commit()
    sender = FakeSender()

    response = register_with_referral(
        email_api,
        db_session,
        sender,
        "convite@example.com",
        referral_code=code.code,
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["referral"] == {"status": "pending", "reason_code": None}

    invitee_id = uuid.UUID(body["user"]["id"])
    invite = db_session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitee_id)
    )
    assert invite is not None
    assert invite.status == "PENDING"
    assert invite.referrer_user_id == referrer
    assert referral_keys(db_session, referrer) == []
    assert REFERRAL_REDEEMED in analytics_names(db_session)


def test_phone_registration_accepts_referral_code(
    phone_api: TestClient,
    db_session: Session,
    sms_sender: RecordingSmsSender,
) -> None:
    referrer, code = make_referrer(db_session, now=utcnow())
    created = phone_api.post(
        "/api/v1/auth/phone/challenges",
        json={"phone": "+5511977776666", "purpose": "registration"},
    )
    assert created.status_code == 202, created.text
    message = sms_sender.last_message()
    assert message is not None
    verified = phone_api.post(
        f"/api/v1/auth/phone/challenges/{created.json()['challenge_id']}/verify",
        json={"code": message.code},
    )
    assert verified.status_code == 200, verified.text

    response = phone_api.post(
        "/api/v1/auth/registration",
        json={
            "challenge_id": verified.json()["challenge_id"],
            "referral_code": code.code,
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["referral"] == {"status": "pending", "reason_code": None}
    invitee_id = uuid.UUID(response.json()["user"]["id"])
    invite = db_session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitee_id)
    )
    assert invite is not None
    assert invite.referrer_user_id == referrer
    assert referral_keys(db_session, referrer) == []


def test_registration_without_code_is_unchanged(
    email_api: TestClient,
    db_session: Session,
) -> None:
    sender = FakeSender()
    response = register_with_referral(
        email_api,
        db_session,
        sender,
        "sem-codigo@example.com",
        referral_code=None,
    )
    assert response.status_code == 201, response.text
    assert response.json()["referral"] is None
    assert db_session.scalar(select(func.count()).select_from(ReferralInvite)) == 0


def test_invalid_code_does_not_create_account_or_consume_receipt(
    email_api: TestClient,
    db_session: Session,
) -> None:
    sender = FakeSender()
    issued, code = code_for(email_api, db_session, sender, "invalido@example.com", "registration")
    verified = post_verify(email_api, issued["challenge_id"], code)
    assert verified.status_code == 200

    response = email_api.post(
        "/api/v1/auth/email/register",
        json={
            "challenge_id": verified.json()["challenge_id"],
            "email": "invalido@example.com",
            "password": PASSWORD,
            "referral_code": "AAAAAAA2",
        },
    )
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "invalid_referral_code"}}
    assert db_session.scalar(select(func.count()).select_from(UserEmail)) == 0
    challenge = db_session.get(PhoneChallenge, uuid.UUID(verified.json()["challenge_id"]))
    assert challenge is not None and challenge.receipt_used_at is None


def test_expired_code_does_not_create_account(
    email_api: TestClient,
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session, now=utcnow())
    code.expires_at = utcnow() - timedelta(seconds=1)
    code.created_at = utcnow() - timedelta(days=31)
    db_session.commit()
    sender = FakeSender()

    response = register_with_referral(
        email_api,
        db_session,
        sender,
        "expirado@example.com",
        referral_code=code.code,
    )
    assert response.status_code == 409
    assert response.json() == {"detail": {"code": "referral_expired"}}
    assert db_session.scalar(select(func.count()).select_from(UserEmail)) == 0


def test_same_invitee_cannot_reserve_twice(db_session: Session) -> None:
    _, code = make_referrer(db_session)
    invitee = make_user(db_session)
    create_invite(db_session, invitee_user_id=invitee, raw_code=code.code, now=NOW)
    with pytest.raises(ReferralAlreadyUsed):
        create_invite(db_session, invitee_user_id=invitee, raw_code=code.code, now=NOW)


def test_self_referral_by_installation_rejects_invite_but_keeps_account(
    email_api: TestClient,
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session, now=utcnow())
    token = make_token(db_session, referrer)
    install_id = "9c1e7f52-8b3a-4f1d-9c2e-7a6b5d4c3e21"

    viewed = email_api.get(
        "/api/v1/me/referral",
        headers={**bearer(token), "X-Installation-Id": install_id},
    )
    assert viewed.status_code == 200
    assert viewed.json()["code"] == code.code
    stored_code = db_session.get(ReferralCode, code.id)
    assert stored_code is not None
    assert stored_code.owner_installation_hash is not None
    assert stored_code.owner_installation_hash != install_id
    assert len(stored_code.owner_installation_hash) == 64

    sender = FakeSender()
    response = register_with_referral(
        email_api,
        db_session,
        sender,
        "auto@example.com",
        referral_code=code.code,
        installation_id=install_id,
    )
    assert response.status_code == 201, response.text
    assert response.json()["referral"] == {
        "status": "rejected",
        "reason_code": "referral_self",
    }
    invitee_id = uuid.UUID(response.json()["user"]["id"])
    invite = db_session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitee_id)
    )
    assert invite is not None
    assert invite.status == "REJECTED"
    assert invite.reason_code == "referral_self"
    assert invite.invitee_installation_hash == stored_code.owner_installation_hash
    assert referral_keys(db_session, referrer) == []


def test_get_referral_requires_auth_and_only_returns_callers_data(
    api: TestClient,
    db_session: Session,
) -> None:
    unauthenticated = api.get("/api/v1/me/referral")
    assert unauthenticated.status_code == 401
    assert unauthenticated.json() == {"detail": {"code": "invalid_token"}}

    owner_a, code_a = make_referrer(db_session)
    owner_b, code_b = make_referrer(db_session)
    _, _ = add_invite(db_session, owner_b, code_b)
    token_a = make_token(db_session, owner_a)

    response = api.get("/api/v1/me/referral", headers=bearer(token_a))
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == code_a.code
    assert body["invitees"] == {"pending": 0, "qualified": 0, "rejected": 0, "expired": 0}
    assert "user_id" not in body
    assert "invitees_detail" not in body

    token_b = make_token(db_session, owner_b)
    response_b = api.get("/api/v1/me/referral", headers=bearer(token_b))
    assert response_b.status_code == 200
    assert response_b.json()["code"] == code_b.code
    assert response_b.json()["invitees"]["pending"] == 1


def test_first_finalized_match_with_presence_qualifies_and_credits_both_sides(
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    match = make_match(db_session, [invitee])

    qualified = qualify_for_finalized_match(db_session, match, now=NOW)
    assert qualified == 1
    refreshed = db_session.get(ReferralInvite, invite.id)
    assert refreshed is not None
    assert refreshed.status == "QUALIFIED"
    assert refreshed.qualified_at == NOW
    assert refreshed.qualified_match_id == match.id
    season = active_season(db_session, NOW)
    assert refreshed.season_id == season.id

    referrer_keys = referral_keys(db_session, referrer)
    invitee_keys = referral_keys(db_session, invitee)
    assert len(referrer_keys) == 1
    assert len(invitee_keys) == 1
    for key in (*referrer_keys, *invitee_keys):
        assert key.status == "AVAILABLE"
        assert key.source == "referral"
        assert key.season_id == season.id
        assert key.expires_at == season.ends_at
    assert referrer_keys[0].source_ref == f"referral:{invite.id}:referrer"
    assert invitee_keys[0].source_ref == f"referral:{invite.id}:invitee"

    names = analytics_names(db_session)
    assert REFERRAL_QUALIFIED in names
    assert names.count(REFERRAL_CREDIT_GRANTED) == 2


def test_qualification_is_idempotent_on_replay(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    invitee, _ = add_invite(db_session, referrer, code)
    match = make_match(db_session, [invitee])

    assert qualify_for_finalized_match(db_session, match, now=NOW) == 1
    assert qualify_for_finalized_match(db_session, match, now=NOW) == 0
    assert qualify_for_finalized_match(db_session, match, now=NOW) == 0

    assert (
        db_session.scalar(
            select(func.count()).select_from(LobbyKey).where(LobbyKey.source == "referral")
        )
        == 2
    )
    assert analytics_names(db_session).count(REFERRAL_QUALIFIED) == 1


def test_cancelled_no_show_and_disputed_matches_do_not_qualify(
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)

    cancelled = make_match(db_session, [invitee], state="CANCELLED", finalized_at=None)
    assert qualify_for_finalized_match(db_session, cancelled, now=NOW) == 0
    disputed = make_match(db_session, [invitee], state="DISPUTED", finalized_at=None)
    assert qualify_for_finalized_match(db_session, disputed, now=NOW) == 0
    no_show = make_match(db_session, [invitee], participant_status="no_show")
    assert qualify_for_finalized_match(db_session, no_show, now=NOW) == 0
    assert db_session.get(ReferralInvite, invite.id).status == "PENDING"

    finalized = make_match(db_session, [invitee])
    assert qualify_for_finalized_match(db_session, finalized, now=NOW) == 1


def test_monthly_limit_rejects_fourth_qualified_invite(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    invitees = [add_invite(db_session, referrer, code)[0] for _ in range(4)]

    for invitee in invitees[:3]:
        match = make_match(db_session, [invitee])
        assert qualify_for_finalized_match(db_session, match, now=NOW) == 1

    fourth = make_match(db_session, [invitees[3]])
    assert qualify_for_finalized_match(db_session, fourth, now=NOW) == 0
    invite = db_session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitees[3])
    )
    assert invite is not None
    assert invite.status == "REJECTED"
    assert invite.reason_code == "referral_limit"
    assert len(referral_keys(db_session, referrer)) == 3
    assert referral_keys(db_session, invitees[3]) == []


def test_season_limit_rejects_tenth_qualified_invite(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    season = active_season(db_session, NOW)
    match = make_match(db_session, [make_user(db_session)])
    other_match = make_match(db_session, [make_user(db_session)])

    for index in range(9):
        qualified_at = NOW - timedelta(days=70 - index * 5)
        add_qualified_invite(
            db_session,
            referrer,
            code,
            qualified_at=qualified_at,
            season_id=season.id,
            match_id=other_match.id,
        )

    invitee, _ = add_invite(db_session, referrer, code)
    tenth = make_match(db_session, [invitee])
    assert qualify_for_finalized_match(db_session, tenth, now=NOW) == 0
    invite = db_session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitee)
    )
    assert invite is not None and invite.status == "REJECTED"
    assert invite.reason_code == "referral_limit"
    assert referral_keys(db_session, referrer) == []
    assert db_session.get(Match, match.id) is not None


def test_installation_limit_rejects_fourth_account_on_same_device(db_session: Session) -> None:
    install_hash = "a" * 64
    invitees: list[uuid.UUID] = []
    for _ in range(4):
        referrer, code = make_referrer(db_session)
        invitee, _ = add_invite(db_session, referrer, code, install_hash=install_hash)
        invitees.append(invitee)

    statuses = []
    for invitee in invitees:
        match = make_match(db_session, [invitee])
        statuses.append(qualify_for_finalized_match(db_session, match, now=NOW))

    assert statuses == [1, 1, 1, 0]
    last = db_session.scalar(
        select(ReferralInvite).where(ReferralInvite.invitee_user_id == invitees[3])
    )
    assert last is not None and last.status == "REJECTED"
    assert last.reason_code == "referral_limit"


def test_suspended_referrer_does_not_receive_but_invitee_does(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    referrer_row = db_session.get(User, referrer)
    assert referrer_row is not None
    referrer_row.status = "suspended"
    db_session.flush()

    match = make_match(db_session, [invitee])
    assert qualify_for_finalized_match(db_session, match, now=NOW) == 1
    assert db_session.get(ReferralInvite, invite.id).status == "QUALIFIED"
    assert referral_keys(db_session, referrer) == []
    assert len(referral_keys(db_session, invitee)) == 1


def test_suspended_invitee_stays_pending_and_expires_later(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    invitee_row = db_session.get(User, invitee)
    assert invitee_row is not None
    invitee_row.status = "suspended"
    db_session.flush()

    match = make_match(db_session, [invitee])
    assert qualify_for_finalized_match(db_session, match, now=NOW) == 0
    assert db_session.get(ReferralInvite, invite.id).status == "PENDING"

    # A partida existe dentro da janela, mas o convidado segue suspenso quando
    # a janela fecha: o convite vence sem crédito em vez de ficar eterno.
    invite.expires_at = NOW + timedelta(days=1)
    db_session.flush()
    assert expire_pending(db_session, now=NOW + timedelta(days=2)) == 1
    assert db_session.get(ReferralInvite, invite.id).status == "EXPIRED"
    assert referral_keys(db_session, referrer) == []
    assert referral_keys(db_session, invitee) == []


def test_expiration_qualifies_a_match_finalized_inside_the_window_first(
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    match = make_match(db_session, [invitee], finalized_at=NOW - timedelta(days=2))
    invite.created_at = NOW - timedelta(days=100)
    invite.expires_at = NOW - timedelta(days=1)
    db_session.flush()

    assert expire_pending(db_session, now=NOW) == 0
    refreshed = db_session.get(ReferralInvite, invite.id)
    assert refreshed is not None and refreshed.status == "QUALIFIED"
    assert len(referral_keys(db_session, referrer)) == 1
    assert len(referral_keys(db_session, invitee)) == 1
    assert db_session.get(Match, match.id) is not None


def test_expired_invite_without_match_emits_event_and_no_credit(db_session: Session) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    invite.created_at = NOW - timedelta(days=100)
    invite.expires_at = NOW - timedelta(seconds=1)
    db_session.flush()

    assert expire_pending(db_session, now=NOW) == 1
    assert db_session.get(ReferralInvite, invite.id).status == "EXPIRED"
    assert referral_keys(db_session, referrer) == []
    assert referral_keys(db_session, invitee) == []
    assert REFERRAL_INVITE_EXPIRED in analytics_names(db_session)


def test_without_active_season_invite_qualifies_and_credits_when_season_opens(
    db_session: Session,
) -> None:
    season = active_season(db_session, NOW)
    season.status = "closed"
    db_session.flush()

    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    match = make_match(db_session, [invitee])

    assert qualify_for_finalized_match(db_session, match, now=NOW) == 1
    refreshed = db_session.get(ReferralInvite, invite.id)
    assert refreshed is not None
    assert refreshed.status == "QUALIFIED"
    assert refreshed.season_id is None
    assert referral_keys(db_session, referrer) == []
    assert referral_keys(db_session, invitee) == []

    season.status = "active"
    db_session.flush()
    assert grant_qualified_without_keys(db_session, now=NOW) == 2
    assert len(referral_keys(db_session, referrer)) == 1
    assert len(referral_keys(db_session, invitee)) == 1
    assert grant_qualified_without_keys(db_session, now=NOW) == 0


def test_overview_reports_quota_counts_and_keys(
    api: TestClient,
    db_session: Session,
) -> None:
    referrer, code = make_referrer(db_session)
    invitee, invite = add_invite(db_session, referrer, code)
    match = make_match(db_session, [invitee])
    qualify_for_finalized_match(db_session, match, now=NOW)
    token = make_token(db_session, referrer)

    response = api.get("/api/v1/me/referral", headers=bearer(token))
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == code.code
    assert body["invitees"] == {"pending": 0, "qualified": 1, "rejected": 0, "expired": 0}
    assert body["keys_credited"] == 1
    assert body["quota"] == {
        "month": {"used": 1, "limit": 3},
        "season": {"used": 1, "limit": 9},
    }
    assert db_session.get(ReferralInvite, invite.id).status == "QUALIFIED"
