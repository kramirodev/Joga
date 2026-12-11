"""Aprovação simulada do pagamento do Passe de Elite (Q-63).

A rota só existe no PSP simulador; em produção (``mercadopago``) responde 404.
A aprovação reusa o mesmo caminho do webhook/sync, então entregar duas vezes
não duplica tickets, ledger nem auditoria.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.catalog_v2.checkout import create_season_pass
from app.modules.catalog_v2.entitlements import has_entitlement
from app.modules.catalog_v2.models import (
    CatalogV2SeasonPass,
    CatalogV2SeasonPassDelivery,
)
from app.modules.catalog_v2.seed import seed_catalog_v2
from app.modules.identity.models import AuditLog
from app.modules.ledger.models import LedgerTransaction
from app.modules.payments.adapter import ProviderStatus
from app.modules.payments.models import PurchasePayment
from app.modules.payments.purchase import apply_status, payment_for
from app.modules.tickets.models import TicketLot
from app.modules.tickets.service import get_balance
from tests.helpers_results import make_token, make_user

SEASON_PASS_REF = "catalog_v2_season_pass"
SEASON_PASS_BENEFITS = (
    "season_track",
    "cosmetics",
    "advanced_stats",
    "private_lobby",
    "cep_search",
)


def catalog_client(
    client: TestClient,
    db_session: Session,
    **overrides: Any,
) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    values: dict[str, Any] = {"catalog_v2_enabled": True}
    values.update(overrides)
    base = get_settings()
    client.app.dependency_overrides[get_session] = override_session
    client.app.dependency_overrides[get_settings] = lambda: base.model_copy(update=values)
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def seed(session: Session) -> None:
    seed_catalog_v2(session)
    session.commit()


def buy_pass(api: TestClient, token: str, **payload: Any) -> uuid.UUID:
    body = {"payment_method": "pix", **payload}
    created = api.post("/api/v1/me/catalog/season-passes", headers=bearer(token), json=body)
    assert created.status_code == 201, created.text
    return uuid.UUID(created.json()["season_pass"]["id"])


def simulate(api: TestClient, token: str, pass_id: uuid.UUID) -> Any:
    return api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/simulate",
        headers=bearer(token),
    )


def test_simulate_approves_and_activates_the_season_pass(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = buy_pass(api, token)

    response = simulate(api, token, pass_id)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["season_pass"]["id"] == str(pass_id)
    assert body["season_pass"]["status"] == "active"
    assert body["season_pass"]["paid_at"] is not None
    assert body["season_pass"]["tickets_included"] == 0
    assert body["season_pass"]["tickets_granted"] == 0
    assert body["season_pass"]["tickets_redeemed"] == 0
    assert body["season_pass"]["starts_at"] is not None
    assert body["season_pass"]["ends_at"] is not None
    assert body["payment"]["status"] == "paid"
    assert body["payment"]["amount_cents"] == 4_250

    db_session.expire_all()
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    assert season_pass.status == "active"
    payment = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert payment is not None
    assert payment.paid_at is not None
    assert payment.provider == "simulator"
    assert payment.provider_status == "approved"
    assert season_pass.tickets_granted == 0
    assert get_balance(db_session, user_id) == 0
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(TicketLot)
            .where(
                TicketLot.user_id == user_id,
                TicketLot.ref_type == "catalog_v2_pass",
            )
        )
        == 0
    )

    for benefit in SEASON_PASS_BENEFITS:
        assert has_entitlement(db_session, user_id, benefit) is True
    assert has_entitlement(db_session, user_id, "tickets") is False
    assert has_entitlement(db_session, user_id, "unknown_benefit") is False

    sales = db_session.scalar(
        select(func.count())
        .select_from(LedgerTransaction)
        .where(LedgerTransaction.kind == "catalog_v2_sale")
    )
    assert sales == 1


def test_repeated_simulation_does_not_duplicate_delivery(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = buy_pass(api, token)

    first = simulate(api, token, pass_id)
    second = simulate(api, token, pass_id)
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert second.json()["season_pass"]["id"] == first.json()["season_pass"]["id"]
    assert second.json()["season_pass"]["status"] == "active"
    assert second.json()["payment"]["status"] == "paid"

    db_session.expire_all()
    assert get_balance(db_session, user_id) == 0
    lots = list(
        db_session.scalars(
            select(TicketLot).where(
                TicketLot.user_id == user_id,
                TicketLot.ref_type == "catalog_v2_pass",
            )
        ).all()
    )
    assert lots == []
    deliveries = db_session.scalar(
        select(func.count())
        .select_from(CatalogV2SeasonPassDelivery)
        .where(CatalogV2SeasonPassDelivery.season_pass_id == pass_id)
    )
    assert deliveries == 0
    payments = db_session.scalar(
        select(func.count())
        .select_from(PurchasePayment)
        .where(PurchasePayment.kind == SEASON_PASS_REF)
    )
    assert payments == 1
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(LedgerTransaction)
            .where(LedgerTransaction.kind == "catalog_v2_sale")
        )
        == 1
    )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(LedgerTransaction)
            .where(LedgerTransaction.kind == "catalog_v2_delivery")
        )
        == 1
    )
    audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.action == "catalog_v2.season_pass.simulate_payment")
    )
    assert audits == 1


def test_simulate_already_active_pass_is_idempotent(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = buy_pass(api, token)

    # Passe já ativo por outro caminho (webhook/sync do mesmo PSP).
    payment = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert payment is not None
    apply_status(db_session, payment, _approved_status(payment))
    db_session.commit()

    response = simulate(api, token, pass_id)
    assert response.status_code == 200, response.text
    assert response.json()["season_pass"]["status"] == "active"
    assert response.json()["payment"]["status"] == "paid"

    db_session.expire_all()
    assert get_balance(db_session, user_id) == 0
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(LedgerTransaction)
            .where(LedgerTransaction.kind == "catalog_v2_sale")
        )
        == 1
    )


def _approved_status(payment: PurchasePayment) -> ProviderStatus:
    return ProviderStatus(
        provider="simulator",
        provider_order_id=payment.provider_order_id or "",
        provider_payment_id=payment.provider_payment_id,
        status="approved",
        status_detail="accredited",
        amount_cents=payment.amount_cents,
        external_reference=f"{payment.kind}:{payment.reference_id}",
        raw={"test": True},
    )


def test_simulate_card_checkout_uses_a_stable_payment_id(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = buy_pass(api, token, payment_method="card", installments=3)

    payment = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert payment is not None
    assert payment.provider_payment_id is None  # preference só tem o order id

    first = simulate(api, token, pass_id)
    assert first.status_code == 200, first.text
    db_session.expire_all()
    paid = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert paid is not None
    assert paid.provider_payment_id is not None
    assert paid.provider_payment_id.startswith("SIMPAY-")
    stable_id = paid.provider_payment_id

    second = simulate(api, token, pass_id)
    assert second.status_code == 200, second.text
    db_session.expire_all()
    replay = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert replay is not None
    assert replay.provider_payment_id == stable_id
    assert get_balance(db_session, user_id) == 0


def test_other_user_gets_404(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    owner_token = make_token(db_session, make_user(db_session))
    pass_id = buy_pass(api, owner_token)

    other_token = make_token(db_session, make_user(db_session))
    response = simulate(api, other_token, pass_id)
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "not_found"

    db_session.expire_all()
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    assert season_pass.status == "pending"
    payment = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert payment is not None
    assert payment.paid_at is None


def test_mercadopago_environment_hides_the_route(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session, psp_provider="mercadopago")
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = buy_pass(api, token)

    response = simulate(api, token, pass_id)
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "not_found"

    db_session.expire_all()
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    assert season_pass.status == "pending"
    payment = payment_for(db_session, SEASON_PASS_REF, pass_id)
    assert payment is not None
    assert payment.paid_at is None
    assert get_balance(db_session, user_id) == 0


def test_pass_without_payment_gets_404(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    # Passe criado sem checkout: não há cobrança para aprovar.
    season_pass = create_season_pass(
        db_session,
        user_id,
        product_code="passe_temporada",
        payment_method="pix",
        installments=1,
    )
    db_session.commit()

    response = simulate(api, token, season_pass.id)
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "not_found"

    db_session.expire_all()
    still_pending = db_session.get(CatalogV2SeasonPass, season_pass.id)
    assert still_pending is not None
    assert still_pending.status == "pending"


def test_simulate_requires_auth(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    response = api.post(
        f"/api/v1/me/catalog/season-passes/{uuid.uuid4()}/simulate",
    )
    assert response.status_code == 401
