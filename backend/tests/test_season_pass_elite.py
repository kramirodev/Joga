"""Passe de Elite: entitlement unificado, flag de compra, contrato e grant."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.catalog_v2.models import CatalogV2SeasonPass, CatalogV2Subscription
from app.modules.catalog_v2.seed import PASS_CODE, get_active_product, seed_catalog_v2
from app.modules.catalog_v2.service import quote_for_product
from app.modules.identity.clock import utcnow
from app.modules.identity.models import AuditLog
from app.modules.passes.models import PassSubscription
from app.modules.passes.service import active_pass_entitlement, has_active_pass
from app.modules.season.service import active_season
from app.modules.tickets.service import get_balance
from tests.helpers_results import make_token, make_user


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def elite_client(
    client: TestClient,
    db_session: Session,
    **overrides: Any,
) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    values: dict[str, Any] = {
        "catalog_v2_enabled": False,
        "season_pass_purchase_enabled": False,
    }
    values.update(overrides)
    base = get_settings()
    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: base.model_copy(update=values)
    return client


def seed(session: Session) -> None:
    seed_catalog_v2(session)
    session.commit()


def make_legacy_subscription(
    session: Session,
    user_id: uuid.UUID,
    *,
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    status: str = "active",
) -> PassSubscription:
    moment = utcnow()
    subscription = PassSubscription(
        user_id=user_id,
        plan_code="mensal_40",
        tickets_per_month=40,
        amount_cents=12_800,
        cycle_months=1,
        unit_price_cents=320,
        installments=1,
        status=status,
        starts_at=starts_at or moment - timedelta(days=1),
        ends_at=ends_at or moment + timedelta(days=30),
        paid_at=moment - timedelta(days=1),
    )
    session.add(subscription)
    session.flush()
    return subscription


def make_season_pass(
    session: Session,
    user_id: uuid.UUID,
    *,
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    status: str = "active",
    amount_cents: int = 4_250,
) -> CatalogV2SeasonPass:
    product = get_active_product(session, PASS_CODE)
    assert product is not None
    season = active_season(session, utcnow())
    moment = utcnow()
    row = CatalogV2SeasonPass(
        user_id=user_id,
        product_id=product.id,
        season_id=season.id,
        amount_cents=amount_cents,
        payment_method="pix",
        installments=1,
        catalog_version=product.catalog_version,
        price_snapshot={},
        status=status,
        starts_at=starts_at or moment - timedelta(days=1),
        ends_at=ends_at or moment + timedelta(days=30),
    )
    session.add(row)
    session.flush()
    return row


# --- Entitlement unificado -------------------------------------------------


def test_entitlement_none(client: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    entitlement = active_pass_entitlement(db_session, user_id, utcnow())
    assert entitlement.active is False
    assert entitlement.source is None
    assert has_active_pass(db_session, user_id, utcnow()) is False


def test_entitlement_active_subscription(client: TestClient, db_session: Session) -> None:
    user_id = make_user(db_session)
    make_legacy_subscription(db_session, user_id)
    entitlement = active_pass_entitlement(db_session, user_id, utcnow())
    assert entitlement.active is True
    assert entitlement.source == "subscription"
    assert has_active_pass(db_session, user_id, utcnow()) is True


def test_entitlement_active_season_pass(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    user_id = make_user(db_session)
    row = make_season_pass(db_session, user_id)
    entitlement = active_pass_entitlement(db_session, user_id, utcnow())
    assert entitlement.active is True
    assert entitlement.source == "season_pass"
    assert entitlement.reference_id == row.id
    assert has_active_pass(db_session, user_id, utcnow()) is True


def test_entitlement_both_prefers_season_pass(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    user_id = make_user(db_session)
    make_legacy_subscription(db_session, user_id)
    row = make_season_pass(db_session, user_id)
    entitlement = active_pass_entitlement(db_session, user_id, utcnow())
    assert entitlement.active is True
    assert entitlement.source == "season_pass"
    assert entitlement.reference_id == row.id


def test_entitlement_expired_window_is_inactive(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    moment = utcnow()
    expired_user = make_user(db_session)
    make_season_pass(
        db_session,
        expired_user,
        starts_at=moment - timedelta(days=90),
        ends_at=moment - timedelta(days=1),
    )
    assert active_pass_entitlement(db_session, expired_user, moment).active is False

    subscription_user = make_user(db_session)
    make_legacy_subscription(
        db_session,
        subscription_user,
        starts_at=moment - timedelta(days=40),
        ends_at=moment - timedelta(days=1),
    )
    assert active_pass_entitlement(db_session, subscription_user, moment).active is False


def test_entitlement_accepts_v2_subscription(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    user_id = make_user(db_session)
    product = get_active_product(db_session, "assinatura_mensal_40")
    assert product is not None
    moment = utcnow()
    row = CatalogV2Subscription(
        user_id=user_id,
        product_id=product.id,
        plan_code=product.code,
        tickets_per_month=40,
        amount_cents=13_560,
        payment_method="pix",
        installments=1,
        catalog_version=product.catalog_version,
        price_snapshot={},
        status="active",
        starts_at=moment - timedelta(days=1),
        ends_at=moment + timedelta(days=30),
        paid_at=moment - timedelta(days=1),
    )
    db_session.add(row)
    db_session.flush()
    entitlement = active_pass_entitlement(db_session, user_id, moment)
    assert entitlement.active is True
    assert entitlement.source == "subscription"


# --- Flag separada de compra ----------------------------------------------


def test_season_pass_flag_off_returns_404(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session)
    token = make_token(db_session, make_user(db_session))

    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix"},
    )
    assert created.status_code == 404
    missing = api.get(
        f"/api/v1/me/catalog/season-passes/{uuid.uuid4()}",
        headers=bearer(token),
    )
    assert missing.status_code == 404


def test_season_pass_flag_opens_only_the_pass_flow(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session, season_pass_purchase_enabled=True)
    token = make_token(db_session, make_user(db_session))

    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "card", "installments": 3},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    season_pass_id = body["season_pass"]["id"]
    assert body["season_pass"]["amount_cents"] == 4_699
    assert body["payment"]["checkout_url"]

    # Lê o próprio passe e a cotação sem abrir o catálogo.
    read = api.get(f"/api/v1/me/catalog/season-passes/{season_pass_id}", headers=bearer(token))
    assert read.status_code == 200, read.text
    receipt = api.get(
        f"/api/v1/me/catalog/season-passes/{season_pass_id}/receipt",
        headers=bearer(token),
    )
    assert receipt.status_code == 409
    quote = api.get(
        f"/api/v1/me/catalog/season-passes/{season_pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.status_code == 200, quote.text
    assert quote.json()["unavailable_reason"] == "not_paid"

    # Catálogo completo e assinatura de tickets continuam fechados.
    assert api.get("/api/v1/me/catalog", headers=bearer(token)).status_code == 404
    blocked = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "pix"},
    )
    assert blocked.status_code == 404


def test_master_flag_still_opens_season_pass(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session, catalog_v2_enabled=True)
    token = make_token(db_session, make_user(db_session))
    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix"},
    )
    assert created.status_code == 201, created.text


# --- GET /me/season-pass ---------------------------------------------------


def test_season_pass_state_requires_auth(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session, season_pass_purchase_enabled=True)
    response = api.get("/api/v1/me/season-pass")
    assert response.status_code == 401


def test_season_pass_state_without_pass(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session, season_pass_purchase_enabled=True)
    token = make_token(db_session, make_user(db_session))
    response = api.get("/api/v1/me/season-pass", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["active"] is False
    assert body["source"] is None
    assert body["status"] == "none"
    assert body["benefits"] == []
    assert body["purchase_available"] is True
    assert body["offer"]["pix_cents"] == 4_250
    assert body["offer"]["card_1x_cents"] == 4_497
    assert body["offer"]["card_3x_cents"] == 4_699
    assert body["offer"]["card_3x_installments_cents"] == [1_566, 1_566, 1_567]


def test_season_pass_state_with_active_pass(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session)
    user_id = make_user(db_session)
    row = make_season_pass(db_session, user_id)
    token = make_token(db_session, user_id)
    response = api.get("/api/v1/me/season-pass", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["active"] is True
    assert body["source"] == "season_pass"
    assert body["status"] == "active"
    assert body["season_pass_id"] == str(row.id)
    assert body["expires_at"] is not None
    assert "season_track" in body["benefits"]
    assert "cep_search" in body["benefits"]
    assert "network" in body["benefits"]
    assert "tickets" not in body["benefits"]
    assert body["purchase_available"] is False
    assert body["offer"] is None


def test_season_pass_state_with_subscription(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session)
    user_id = make_user(db_session)
    make_legacy_subscription(db_session, user_id)
    token = make_token(db_session, user_id)
    body = api.get("/api/v1/me/season-pass", headers=bearer(token)).json()
    assert body["active"] is True
    assert body["source"] == "subscription"
    assert body["status"] == "active"
    assert body["benefits"] == ["tickets"]
    assert body["season_pass_id"] is None


def test_season_pass_state_does_not_leak_other_player(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = elite_client(client, db_session)
    owner_id = make_user(db_session)
    owner_pass = make_season_pass(db_session, owner_id)
    other_token = make_token(db_session, make_user(db_session))
    body = api.get("/api/v1/me/season-pass", headers=bearer(other_token)).json()
    assert body["active"] is False
    assert body["season_pass_id"] is None
    assert body["season_pass_id"] != str(owner_pass.id)


# --- Grant administrativo --------------------------------------------------


def test_grant_requires_platform_admin(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = elite_client(client, db_session)
    token = make_token(db_session, make_user(db_session))
    target_id = make_user(db_session)
    response = api.post(
        f"/api/v1/admin/users/{target_id}/season-pass/grant",
        headers=bearer(token),
        json={"reason": "teste de ponta a ponta"},
    )
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "forbidden"


def test_grant_is_audited_and_idempotent(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    admin_id = make_user(db_session)
    target_id = make_user(db_session)
    api = elite_client(client, db_session, platform_admins=str(admin_id))
    token = make_token(db_session, admin_id)

    first = api.post(
        f"/api/v1/admin/users/{target_id}/season-pass/grant",
        headers=bearer(token),
        json={"reason": "liberar passe para teste"},
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["created"] is True
    assert body["status"] == "active"
    assert body["tickets_granted"] == 0
    season_pass_id = body["season_pass_id"]

    second = api.post(
        f"/api/v1/admin/users/{target_id}/season-pass/grant",
        headers=bearer(token),
        json={"reason": "repetir concessão"},
    )
    assert second.status_code == 200, second.text
    assert second.json()["created"] is False
    assert second.json()["season_pass_id"] == season_pass_id

    count = db_session.scalar(
        select(func.count())
        .select_from(CatalogV2SeasonPass)
        .where(CatalogV2SeasonPass.user_id == target_id)
    )
    assert count == 1
    assert get_balance(db_session, target_id) == 0

    audits = list(
        db_session.scalars(
            select(AuditLog).where(AuditLog.action == "admin.season_pass.grant")
        ).all()
    )
    assert len(audits) == 2
    assert all(str(item.actor_user_id) == str(admin_id) for item in audits)
    assert audits[0].reason == "liberar passe para teste"
    assert audits[0].details is not None
    assert audits[0].details["target_user_id"] == str(target_id)
    assert audits[0].details["season_pass_id"] == season_pass_id

    user_audit = api.get(f"/api/v1/admin/users/{target_id}/audit", headers=bearer(token))
    assert user_audit.status_code == 200, user_audit.text
    assert any(
        event["action"] == "admin.season_pass.grant" for event in user_audit.json()["events"]
    )

    granted = api.get("/api/v1/me/season-pass", headers=bearer(make_token(db_session, target_id)))
    assert granted.status_code == 200, granted.text
    assert granted.json()["active"] is True
    assert granted.json()["source"] == "season_pass"
    assert granted.json()["season_pass_id"] == season_pass_id


def test_grant_unknown_user_returns_404(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    admin_id = make_user(db_session)
    api = elite_client(client, db_session, platform_admins=str(admin_id))
    token = make_token(db_session, admin_id)
    response = api.post(
        f"/api/v1/admin/users/{uuid.uuid4()}/season-pass/grant",
        headers=bearer(token),
        json={"reason": "usuário inexistente"},
    )
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "user_not_found"


# --- Preço e rótulo --------------------------------------------------------


def test_elite_label_and_prices_come_from_catalog(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    product = get_active_product(db_session, PASS_CODE)
    assert product is not None
    assert product.label == "Passe de Elite"

    pix = quote_for_product(
        db_session, product_code=PASS_CODE, payment_method="pix", installments=1
    )
    card_1x = quote_for_product(
        db_session, product_code=PASS_CODE, payment_method="card", installments=1
    )
    card_3x = quote_for_product(
        db_session, product_code=PASS_CODE, payment_method="card", installments=3
    )
    assert (pix.amount_cents, card_1x.amount_cents, card_3x.amount_cents) == (
        4_250,
        4_497,
        4_699,
    )


def test_season_pass_purchase_flag_defaults_off() -> None:
    from app.core.config import Settings

    assert Settings.model_fields["season_pass_purchase_enabled"].default is False
    assert Settings.model_fields["catalog_v2_enabled"].default is False
