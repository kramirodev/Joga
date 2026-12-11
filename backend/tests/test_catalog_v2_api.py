"""API do catálogo v2 (ADR 0079 P1): flag, preço, Pix, cartão e reembolso."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.catalog_v2.checkout import season_pass_usage
from app.modules.catalog_v2.models import (
    CatalogV2Refund,
    CatalogV2SeasonPass,
    CatalogV2Subscription,
)
from app.modules.catalog_v2.refund import season_pass_refund
from app.modules.catalog_v2.seed import get_active_product, seed_catalog_v2
from app.modules.identity.models import AuditLog
from app.modules.ledger.models import LedgerTransaction
from app.modules.legal import service as legal_service
from app.modules.legal.models import TermsAcceptance
from app.modules.payments.adapter import (
    CheckoutPreferenceRequest,
    CheckoutPreferenceResult,
    ProviderStatus,
    RefundResult,
    SimulatorPspAdapter,
)
from app.modules.payments.dependency import get_psp_adapter
from app.modules.payments.models import PurchasePayment
from app.modules.payments.purchase import apply_status, payment_for
from app.modules.tickets.models import TicketLot
from app.modules.tickets.service import get_balance
from tests.helpers_results import make_token, make_user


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


def paid_status(payment: PurchasePayment, *, status: str = "approved") -> ProviderStatus:
    return ProviderStatus(
        provider="simulator",
        provider_order_id=payment.provider_order_id or "",
        provider_payment_id=payment.provider_payment_id,
        status=status,
        status_detail="accredited",
        amount_cents=payment.amount_cents,
        external_reference=f"{payment.kind}:{payment.reference_id}",
        raw={"test": True},
    )


class PaidOrderAdapter(SimulatorPspAdapter):
    def __init__(self, payment: PurchasePayment) -> None:
        self.payment = payment

    def get_order(self, provider_order_id: str) -> ProviderStatus:
        return ProviderStatus(
            provider="simulator",
            provider_order_id=provider_order_id,
            provider_payment_id=self.payment.provider_payment_id,
            status="processed",
            status_detail="accredited",
            amount_cents=self.payment.amount_cents,
            external_reference=f"{self.payment.kind}:{self.payment.reference_id}",
            raw={"test": True},
        )


class WebhookAdapter(SimulatorPspAdapter):
    def __init__(self, payment: PurchasePayment) -> None:
        self.payment = payment

    def get_payment(self, provider_payment_id: str) -> ProviderStatus:
        return ProviderStatus(
            provider="mercadopago",
            provider_order_id=provider_payment_id,
            provider_payment_id=provider_payment_id,
            status="approved",
            status_detail="accredited",
            amount_cents=self.payment.amount_cents,
            external_reference=f"{self.payment.kind}:{self.payment.reference_id}",
            raw={"test": True},
        )


class CapturingPreferenceAdapter(SimulatorPspAdapter):
    def __init__(self) -> None:
        self.requests: list[CheckoutPreferenceRequest] = []

    def create_checkout_preference(
        self, request: CheckoutPreferenceRequest
    ) -> CheckoutPreferenceResult:
        self.requests.append(request)
        return super().create_checkout_preference(request)


class CountingRefundAdapter(SimulatorPspAdapter):
    def __init__(self) -> None:
        self.refunds: list[int] = []

    def refund(
        self,
        *,
        provider_order_id: str,
        provider_payment_id: str | None,
        amount_cents: int,
    ) -> RefundResult:
        self.refunds.append(amount_cents)
        return super().refund(
            provider_order_id=provider_order_id,
            provider_payment_id=provider_payment_id,
            amount_cents=amount_cents,
        )


class SequencedRefundAdapter(SimulatorPspAdapter):
    """Devolve o próximo status configurado e conta cada chamada ao PSP."""

    def __init__(self, statuses: list[str]) -> None:
        self.statuses = statuses
        self.refunds: list[int] = []

    def refund(
        self,
        *,
        provider_order_id: str,
        provider_payment_id: str | None,
        amount_cents: int,
    ) -> RefundResult:
        self.refunds.append(amount_cents)
        status = self.statuses.pop(0) if self.statuses else "processed"
        return RefundResult(
            provider="simulator",
            refund_id=f"REF-{len(self.refunds)}",
            status=status,
            amount_cents=amount_cents,
            raw={"test": True},
        )


def test_flag_off_returns_404(client: TestClient, db_session: Session) -> None:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)

    response = client.get("/api/v1/me/catalog", headers=bearer(token))
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "not_found"


def test_requires_auth(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    response = api.get("/api/v1/me/catalog")
    assert response.status_code == 401


def test_catalog_prices_come_from_the_table(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    token = make_token(db_session, make_user(db_session))

    response = api.get("/api/v1/me/catalog", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["catalog_version"] == 1
    assert body["refund_enabled"] is True
    assert body["payment_methods"] == {
        "pix": {"installments": [1]},
        "card": {"subscription": [1], "season_pass": [1, 3]},
    }
    assert [plan["code"] for plan in body["plans"]] == [
        "assinatura_mensal_20",
        "assinatura_mensal_40",
        "assinatura_mensal_70",
    ]
    assert [
        (plan["tickets_per_month"], plan["pix_cents"], plan["card_1x_cents"])
        for plan in body["plans"]
    ] == [(20, 6_800, 7_200), (40, 12_800, 13_560), (70, 21_700, 23_030)]
    assert all(plan["months"] == 1 for plan in body["plans"])
    assert all(plan["entitlements"] == ["tickets"] for plan in body["plans"])

    season = body["season_pass"]
    assert season["code"] == "passe_temporada"
    assert season["months"] == 3
    assert season["tickets_included"] == 0
    assert season["pix_cents"] == 4_250
    assert season["card_1x_cents"] == 4_497
    assert season["card_3x_cents"] == 4_699
    assert season["card_3x_installments_cents"] == [1_566, 1_566, 1_567]
    assert "season_track" in season["entitlements"]
    assert "tickets" not in season["entitlements"]
    assert body["current_subscription"] is None
    assert body["current_season_pass"] is None


def test_invalid_installments_are_rejected_by_server(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    token = make_token(db_session, make_user(db_session))

    six = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "card", "installments": 6},
    )
    assert six.status_code == 422, six.text
    assert six.json()["detail"]["code"] == "invalid_payment"

    sub_3x = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "card", "installments": 3},
    )
    assert sub_3x.status_code == 422

    pix_3x = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix", "installments": 3},
    )
    assert pix_3x.status_code == 422

    pass_6x = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "card", "installments": 6},
    )
    assert pass_6x.status_code == 422


def test_subscription_replay_with_idempotency_key_does_not_charge_twice(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    token = make_token(db_session, make_user(db_session))
    headers = {**bearer(token), "Idempotency-Key": "sub-replay-1"}
    payload = {"plan_code": "assinatura_mensal_40", "payment_method": "pix"}

    first = api.post("/api/v1/me/catalog/subscriptions", headers=headers, json=payload)
    second = api.post("/api/v1/me/catalog/subscriptions", headers=headers, json=payload)
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["subscription"]["id"] == second.json()["subscription"]["id"]
    assert first.json()["payment"]["pix"]["copy_paste"]
    assert first.json()["payment"]["amount_cents"] == 12_800

    count = db_session.scalar(
        select(func.count())
        .select_from(PurchasePayment)
        .where(PurchasePayment.kind == "catalog_v2_subscription")
    )
    assert count == 1


def test_duplicate_webhook_activates_and_posts_once(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    created = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "pix"},
    )
    assert created.status_code == 201, created.text
    subscription_id = uuid.UUID(created.json()["subscription"]["id"])
    payment = payment_for(db_session, "catalog_v2_subscription", subscription_id)
    assert payment is not None
    api.app.dependency_overrides[get_psp_adapter] = lambda: WebhookAdapter(payment)

    webhook = {
        "id": "evt-catalog-1",
        "type": "payment",
        "data": {"id": "MP-PAY-1"},
    }
    first = api.post("/api/v1/payments/mercadopago/webhook", json=webhook)
    second = api.post("/api/v1/payments/mercadopago/webhook", json=webhook)
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text

    db_session.expire_all()
    subscription = db_session.get(CatalogV2Subscription, subscription_id)
    assert subscription is not None
    assert subscription.status == "active"
    assert subscription.paid_at is not None
    lots = list(
        db_session.scalars(
            select(TicketLot).where(
                TicketLot.user_id == user_id,
                TicketLot.ref_type == "catalog_v2_cycle",
            )
        ).all()
    )
    assert len(lots) == 1
    assert lots[0].remaining == 20
    sales = db_session.scalar(
        select(func.count())
        .select_from(LedgerTransaction)
        .where(LedgerTransaction.kind == "catalog_v2_sale")
    )
    assert sales == 1


def test_sync_activates_paid_pix(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    created = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_70", "payment_method": "pix"},
    )
    assert created.status_code == 201, created.text
    subscription_id = uuid.UUID(created.json()["subscription"]["id"])
    payment = payment_for(db_session, "catalog_v2_subscription", subscription_id)
    assert payment is not None
    api.app.dependency_overrides[get_psp_adapter] = lambda: PaidOrderAdapter(payment)

    synced = api.post(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/sync",
        headers=bearer(token),
    )
    assert synced.status_code == 200, synced.text
    body = synced.json()
    assert body["subscription"]["status"] == "active"
    assert body["subscription"]["paid_at"] is not None
    assert body["payment"]["status"] == "paid"
    assert len(body["subscription"]["cycles"]) == 1
    assert body["subscription"]["cycles"][0]["tickets"] == 70
    assert get_balance(db_session, user_id) == 70


def test_season_pass_3x_is_allowed_and_never_carries_card_data(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    token = make_token(db_session, make_user(db_session))
    adapter = CapturingPreferenceAdapter()
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter

    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "card", "installments": 3},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["season_pass"]["amount_cents"] == 4_699
    assert body["season_pass"]["installments"] == 3
    assert body["payment"]["checkout_url"].startswith("https://simulator.invalid/checkout/")
    assert len(adapter.requests) == 1
    preference = adapter.requests[0]
    assert preference.installments_max == 3
    assert preference.amount_cents == 4_699
    rendered = json.dumps(asdict(preference), default=str).lower()
    for forbidden in ("card_number", "cvv", "security_code", "cardholder"):
        assert forbidden not in rendered


def test_receipt_only_after_paid(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    token = make_token(db_session, make_user(db_session))
    created = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "pix"},
    )
    subscription_id = uuid.UUID(created.json()["subscription"]["id"])
    pending = api.get(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/receipt",
        headers=bearer(token),
    )
    assert pending.status_code == 409
    assert pending.json()["detail"]["code"] == "receipt_not_available"

    payment = payment_for(db_session, "catalog_v2_subscription", subscription_id)
    assert payment is not None
    apply_status(db_session, payment, paid_status(payment))
    db_session.commit()

    receipt = api.get(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/receipt",
        headers=bearer(token),
    )
    assert receipt.status_code == 200, receipt.text
    body = receipt.json()
    assert body["status"] == "paid"
    assert body["product_code"] == "assinatura_mensal_20"
    assert body["tickets"] == 20
    assert body["amount_cents"] == 6_800
    assert body["unit_amount_cents"] == 340
    assert body["installments"] == 1
    assert body["provider"] == "simulator"


def test_negative_authorization_returns_404(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    owner_id = make_user(db_session)
    owner_token = make_token(db_session, owner_id)
    created = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(owner_token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "pix"},
    )
    subscription_id = created.json()["subscription"]["id"]

    other_token = make_token(db_session, make_user(db_session))
    read = api.get(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}",
        headers=bearer(other_token),
    )
    assert read.status_code == 404
    refund = api.post(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/refund",
        headers=bearer(other_token),
        json={"reason": "tentativa de outro jogador", "confirm": True},
    )
    assert refund.status_code == 404

    payment = payment_for(db_session, "catalog_v2_subscription", uuid.UUID(subscription_id))
    assert payment is not None
    apply_status(db_session, payment, paid_status(payment))
    db_session.commit()

    other_refund = api.post(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/refund",
        headers=bearer(other_token),
        json={"reason": "tentativa de outro jogador", "confirm": True},
    )
    assert other_refund.status_code == 404


def test_season_pass_proportional_refund_is_idempotent(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    adapter = CountingRefundAdapter()
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter

    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix", "installments": 1},
    )
    assert created.status_code == 201, created.text
    pass_id = uuid.UUID(created.json()["season_pass"]["id"])

    # Um mês já usado: a ativação parte de 32 dias atrás.
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    season_pass.starts_at = datetime.now(UTC) - timedelta(days=32)
    payment = payment_for(db_session, "catalog_v2_season_pass", pass_id)
    assert payment is not None
    apply_status(db_session, payment, paid_status(payment))
    db_session.commit()

    usage = season_pass_usage(
        db_session,
        db_session.get(CatalogV2SeasonPass, pass_id),  # type: ignore[arg-type]
    )
    assert usage.grant == 0
    assert usage.redeemed == 0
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

    expected = season_pass_refund(
        months_unused=2,
        tickets_redeemed=0,
        payment_method="pix",
        installments=1,
    )
    assert expected.gross_cents == 2_833
    assert expected.fee_cents == 28
    assert expected.tickets_deduction_cents == 0
    assert expected.net_cents == 2_805

    payload = {"reason": "jogador não vai usar o restante", "confirm": True}
    first = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert body == {
        "status": "refunded",
        "refunded_at": body["refunded_at"],
        "gross_cents": 2_833,
        "fee_cents": 28,
        "deduction_cents": 0,
        "net_cents": 2_805,
    }
    assert adapter.refunds == [2_805]

    second = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert second.status_code == 200, second.text
    assert second.json() == body
    assert adapter.refunds == [2_805]
    refunds = db_session.scalar(
        select(func.count())
        .select_from(CatalogV2Refund)
        .where(CatalogV2Refund.kind == "season_pass")
    )
    assert refunds == 1
    audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.action == "catalog_v2.season_pass.refund")
    )
    assert audits == 1
    audit = db_session.scalar(
        select(AuditLog).where(AuditLog.action == "catalog_v2.season_pass.refund")
    )
    assert audit is not None
    assert audit.actor_user_id == user_id
    assert audit.ip_hash


def test_refund_disabled_is_documented(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session, catalog_v2_refund_enabled=False)
    token = make_token(db_session, make_user(db_session))
    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix"},
    )
    pass_id = created.json()["season_pass"]["id"]
    response = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json={"reason": "pedido com reembolso desligado", "confirm": True},
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "refund_disabled"


def test_catalog_purchase_requires_approved_terms(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    terms = legal_service.create_draft(db_session, version="2026-11-catalog")
    legal_service.approve(db_session, terms, legal_review_ref="parecer-teste")
    db_session.commit()
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)

    without = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "pix"},
    )
    assert without.status_code == 422
    assert without.json()["detail"]["code"] == "terms_not_accepted"

    accepted = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={
            "plan_code": "assinatura_mensal_20",
            "payment_method": "pix",
            "terms_version_id": str(terms.id),
        },
    )
    assert accepted.status_code == 201, accepted.text
    acceptance = db_session.scalar(
        select(TermsAcceptance).where(
            TermsAcceptance.user_id == user_id,
            TermsAcceptance.context == "catalog_v2_purchase",
        )
    )
    assert acceptance is not None
    assert acceptance.terms_version_id == terms.id


def _paid_pass_with_usage(
    api: TestClient,
    db_session: Session,
    token: str,
) -> uuid.UUID:
    """Passe pago há um mês; sem ingressos, o reembolso olha só o tempo."""

    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix", "installments": 1},
    )
    assert created.status_code == 201, created.text
    pass_id = uuid.UUID(created.json()["season_pass"]["id"])
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    season_pass.starts_at = datetime.now(UTC) - timedelta(days=32)
    payment = payment_for(db_session, "catalog_v2_season_pass", pass_id)
    assert payment is not None
    apply_status(db_session, payment, paid_status(payment))
    db_session.commit()
    return pass_id


def test_refund_quote_uses_the_same_calculation_and_has_no_side_effects(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = _paid_pass_with_usage(api, db_session, token)

    quote = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.status_code == 200, quote.text
    body = quote.json()
    assert body["status"] == "quoted"
    assert body["eligible"] is True
    assert body["refund_enabled"] is True
    assert body["gross_cents"] == 2_833
    assert body["fee_cents"] == 28
    assert body["deduction_cents"] == 0
    assert body["net_cents"] == 2_805
    assert body["gross_cents"] - body["deduction_cents"] == 2_833
    assert body["unavailable_reason"] is None

    # Segunda leitura é estável e nenhuma linha de reembolso foi criada.
    again = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert again.json() == body
    assert db_session.scalar(select(func.count()).select_from(CatalogV2Refund)) == 0


def test_refund_quote_requires_auth_and_ownership(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = _paid_pass_with_usage(api, db_session, token)

    anonymous = api.get(f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote")
    assert anonymous.status_code == 401

    other = make_token(db_session, make_user(db_session))
    forbidden = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(other),
    )
    assert forbidden.status_code == 404


def test_refund_quote_respects_disabled_flag(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session, catalog_v2_refund_enabled=False)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    pass_id = _paid_pass_with_usage(api, db_session, token)

    quote = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.status_code == 200, quote.text
    body = quote.json()
    assert body["refund_enabled"] is False
    assert body["eligible"] is False
    assert body["status"] == "quoted"
    assert body["unavailable_reason"] == "refund_disabled"
    assert body["net_cents"] == 2_805
    assert db_session.scalar(select(func.count()).select_from(CatalogV2Refund)) == 0


def _expire_window(*, rows: CatalogV2SeasonPass | CatalogV2Subscription) -> None:
    rows.paid_at = datetime.now(UTC) - timedelta(days=30)


def test_season_pass_outside_window_is_quoted_expired_and_post_is_refused(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    adapter = CountingRefundAdapter()
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    pass_id = _paid_pass_with_usage(api, db_session, token)

    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    _expire_window(rows=season_pass)
    db_session.commit()

    quote = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.status_code == 200, quote.text
    body = quote.json()
    assert body["status"] == "quoted"
    assert body["eligible"] is False
    assert body["unavailable_reason"] == "refund_window_expired"
    assert body["window_ends_at"] is not None
    # Os valores continuam visíveis para transparência.
    assert body["gross_cents"] == 2_833
    assert body["fee_cents"] == 28
    assert body["deduction_cents"] == 0
    assert body["net_cents"] == 2_805

    refused = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json={"reason": "pedido depois da janela de sete dias úteis", "confirm": True},
    )
    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"]["code"] == "refund_not_allowed"
    assert adapter.refunds == []
    assert db_session.scalar(select(func.count()).select_from(CatalogV2Refund)) == 0


def test_subscription_outside_window_is_quoted_expired_and_post_is_refused(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    adapter = CountingRefundAdapter()
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter

    created = api.post(
        "/api/v1/me/catalog/subscriptions",
        headers=bearer(token),
        json={"plan_code": "assinatura_mensal_20", "payment_method": "pix"},
    )
    assert created.status_code == 201, created.text
    subscription_id = uuid.UUID(created.json()["subscription"]["id"])
    payment = payment_for(db_session, "catalog_v2_subscription", subscription_id)
    assert payment is not None
    apply_status(db_session, payment, paid_status(payment))
    db_session.commit()

    subscription = db_session.get(CatalogV2Subscription, subscription_id)
    assert subscription is not None
    _expire_window(rows=subscription)
    db_session.commit()

    quote = api.get(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.status_code == 200, quote.text
    body = quote.json()
    assert body["eligible"] is False
    assert body["unavailable_reason"] == "refund_window_expired"
    assert body["window_ends_at"] is not None
    assert body["net_cents"] == 6_733

    refused = api.post(
        f"/api/v1/me/catalog/subscriptions/{subscription_id}/refund",
        headers=bearer(token),
        json={"reason": "pedido depois da janela de sete dias úteis", "confirm": True},
    )
    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"]["code"] == "refund_not_allowed"
    assert adapter.refunds == []
    assert db_session.scalar(select(func.count()).select_from(CatalogV2Refund)) == 0


def test_failed_refund_requested_inside_window_can_be_retried_after_it(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    adapter = SequencedRefundAdapter(["failed", "processed"])
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    pass_id = _paid_pass_with_usage(api, db_session, token)

    payload = {"reason": "tentar novamente o estorno", "confirm": True}
    first = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert first.status_code == 409, first.text
    assert first.json()["detail"]["code"] == "refund_failed"

    # O pedido original foi feito dentro da janela; o prazo expira depois.
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    _expire_window(rows=season_pass)
    db_session.commit()

    quote = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.status_code == 200, quote.text
    assert quote.json()["status"] == "failed"
    assert quote.json()["eligible"] is True

    second = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert second.status_code == 200, second.text
    assert second.json()["net_cents"] == 2_805
    assert len(adapter.refunds) == 2
    db_session.expire_all()
    refunds = list(db_session.scalars(select(CatalogV2Refund)).all())
    assert len(refunds) == 1
    assert refunds[0].status == "processed"


def test_failed_refund_is_retried_on_the_same_row(client: TestClient, db_session: Session) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    adapter = SequencedRefundAdapter(["failed", "processed"])
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    pass_id = _paid_pass_with_usage(api, db_session, token)

    payload = {"reason": "tentar novamente o estorno", "confirm": True}
    first = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert first.status_code == 409, first.text
    assert first.json()["detail"]["code"] == "refund_failed"
    assert len(adapter.refunds) == 1
    refunds = list(db_session.scalars(select(CatalogV2Refund)).all())
    assert len(refunds) == 1
    assert refunds[0].status == "failed"

    second = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert second.status_code == 200, second.text
    assert second.json()["net_cents"] == 2_805
    assert len(adapter.refunds) == 2
    db_session.expire_all()
    refunds = list(db_session.scalars(select(CatalogV2Refund)).all())
    assert len(refunds) == 1
    assert refunds[0].status == "processed"


def test_pending_refund_is_not_retried_and_is_audited(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    adapter = SequencedRefundAdapter(["pending"])
    api.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    pass_id = _paid_pass_with_usage(api, db_session, token)

    payload = {"reason": "estorno pendente no PSP", "confirm": True}
    first = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    second = api.post(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund",
        headers=bearer(token),
        json=payload,
    )
    assert first.status_code == 409
    assert first.json()["detail"]["code"] == "refund_pending"
    assert second.status_code == 409
    assert second.json()["detail"]["code"] == "refund_pending"
    assert len(adapter.refunds) == 1
    blocked = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.action == "catalog_v2.season_pass.refund_blocked")
    )
    assert blocked == 1
    quote = api.get(
        f"/api/v1/me/catalog/season-passes/{pass_id}/refund/quote",
        headers=bearer(token),
    )
    assert quote.json()["status"] == "pending"
    assert quote.json()["eligible"] is False
    assert quote.json()["unavailable_reason"] == "refund_pending"


def test_season_pass_activation_uses_the_purchased_product(
    client: TestClient, db_session: Session
) -> None:
    seed(db_session)
    api = catalog_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    created = api.post(
        "/api/v1/me/catalog/season-passes",
        headers=bearer(token),
        json={"payment_method": "pix"},
    )
    assert created.status_code == 201, created.text
    pass_id = uuid.UUID(created.json()["season_pass"]["id"])
    season_pass = db_session.get(CatalogV2SeasonPass, pass_id)
    assert season_pass is not None
    product = get_active_product(db_session, "passe_temporada")
    assert product is not None
    assert season_pass.product_id == product.id

    payment = payment_for(db_session, "catalog_v2_season_pass", pass_id)
    assert payment is not None
    apply_status(db_session, payment, paid_status(payment))
    db_session.commit()
    db_session.refresh(season_pass)
    assert season_pass.status == "active"
    assert season_pass.tickets_granted == 0
    assert season_pass_usage(db_session, season_pass).grant == 0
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
