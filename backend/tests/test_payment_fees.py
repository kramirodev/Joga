"""Taxa do PSP por cobrança aprovada (especificação financeira §2.1)."""

from __future__ import annotations

import hashlib
import hmac
import uuid
from collections.abc import Iterator
from dataclasses import replace
from datetime import date

import httpx
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.finance.models import FinanceEvent
from app.modules.payments.adapter import (
    MercadoPagoAdapter,
    ProviderStatus,
    PspFee,
)
from app.modules.payments.dependency import get_psp_adapter
from app.modules.payments.fees import (
    FeeSnapshot,
    calculate_fee,
    normalize_installments,
    normalize_method,
    resolve_fee,
    upsert_fee,
)
from app.modules.payments.models import PaymentFee, PurchasePayment
from app.modules.payments.purchase import apply_status, payment_for
from app.modules.payments.service import PaymentService
from tests.helpers_results import make_token, make_user


def api_client(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def create_purchase(api: TestClient, token: str, pack: str = "pequeno") -> dict:
    response = api.post(
        "/api/v1/me/tickets/purchases",
        headers=bearer(token),
        json={"pack_code": pack},
    )
    assert response.status_code == 201, response.text
    return response.json()


def purchase_payment(db_session: Session, purchase_id: str) -> PurchasePayment:
    payment = payment_for(db_session, "ticket_pack", uuid.UUID(purchase_id))
    assert payment is not None
    return payment


def paid_status(payment: PurchasePayment, fee: PspFee | None) -> ProviderStatus:
    return ProviderStatus(
        provider="mercadopago",
        provider_order_id=payment.provider_order_id or "",
        provider_payment_id=payment.provider_payment_id,
        status="processed",
        status_detail="accredited",
        amount_cents=payment.amount_cents,
        external_reference=f"{payment.kind}:{payment.reference_id}",
        raw={},
        fee=fee,
    )


def webhook_signature(secret: str, timestamp: str, request_id: str, data_id: str) -> str:
    manifest = f"id:{data_id};request-id:{request_id};ts:{timestamp};"
    digest = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return f"ts={timestamp},v1={digest}"


class FeeAdapter:
    """PSP fake que devolve o pagamento pago com a tarifa informada."""

    provider_name = "mercadopago"

    def __init__(self, payment: PurchasePayment, fee: PspFee | None) -> None:
        self.payment = payment
        self.fee = fee

    def get_order(self, provider_order_id: str) -> ProviderStatus:
        return paid_status(self.payment, self.fee)

    def get_payment(self, provider_payment_id: str) -> ProviderStatus:
        return paid_status(self.payment, self.fee)

    def refund(self, **_kwargs: object) -> object:
        raise AssertionError("refund não deve ser chamado")


def webhook_payload(payment: PurchasePayment) -> dict:
    return {
        "id": f"evt-{payment.id}",
        "type": "payment",
        "data": {"id": payment.provider_payment_id},
    }


def approved_event(session: Session, payment: PurchasePayment) -> FinanceEvent:
    event = session.scalar(
        select(FinanceEvent).where(
            FinanceEvent.event_type == "payment.approved",
            FinanceEvent.ref_id == payment.id,
        )
    )
    assert event is not None
    return event


def fee_row(session: Session, payment: PurchasePayment) -> PaymentFee:
    row = session.scalar(select(PaymentFee).where(PaymentFee.payment_id == payment.id))
    assert row is not None
    return row


def test_webhook_with_fee_details_persists_fee_and_event_metadata(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])
    data_id = payment.provider_payment_id or ""

    fee = PspFee(
        method="bank_transfer",
        installments=1,
        psp_fee_cents=34,
        psp_fee_rate_bps=100,
        net_amount_cents=payment.amount_cents - 34,
        settlement_date=date(2026, 12, 10),
        raw={"fee_details": [{"type": "mercadopago_fee", "amount_cents": 34}]},
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: FeeAdapter(payment, fee)
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr("segredo"),
    )
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = api.post(
        "/api/v1/payments/mercadopago/webhook",
        json=webhook_payload(payment),
        headers={
            "x-signature": webhook_signature("segredo", "1", "req-fee", data_id),
            "x-request-id": "req-fee",
        },
    )
    assert response.status_code == 200, response.text

    stored = fee_row(db_session, payment)
    assert stored.method == "pix"
    assert stored.installments == 1
    assert stored.psp_fee_cents == 34
    assert stored.psp_fee_rate_bps == 100
    assert stored.net_amount_cents == payment.amount_cents - 34
    assert stored.settlement_date == date(2026, 12, 10)
    assert stored.fee_source == "psp_webhook"

    event = approved_event(db_session, payment)
    assert event.event_metadata["method"] == "pix"
    assert event.event_metadata["installments"] == 1
    assert event.event_metadata["psp_fee_cents"] == 34
    assert event.event_metadata["net_amount_cents"] == payment.amount_cents - 34
    assert event.event_metadata["settlement_date"] == "2026-12-10"
    assert event.event_metadata["fee_source"] == "psp_webhook"


def test_webhook_without_fee_details_calculates_and_marks_source(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])

    service = PaymentService(db_session, FeeAdapter(payment, None))
    service.handle_webhook(
        provider="mercadopago",
        event_id=f"evt-{payment.id}",
        event_type="payment",
        data_id=payment.provider_payment_id or "",
        payload=webhook_payload(payment),
    )
    db_session.commit()

    stored = fee_row(db_session, payment)
    assert stored.method == "pix"
    assert stored.installments == 1
    assert stored.psp_fee_cents == 34  # 0,99% de R$ 34,00
    assert stored.net_amount_cents == payment.amount_cents - 34
    assert stored.settlement_date is None
    assert stored.fee_source == "calculated"

    event = approved_event(db_session, payment)
    assert event.event_metadata["psp_fee_cents"] == 34
    assert event.event_metadata["fee_source"] == "calculated"


def test_webhook_replay_does_not_duplicate_fee(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])
    fee = PspFee(
        method="pix",
        installments=1,
        psp_fee_cents=34,
        psp_fee_rate_bps=100,
        net_amount_cents=payment.amount_cents - 34,
        settlement_date=None,
        raw={"fee_details": [{"type": "mercadopago_fee", "amount_cents": 34}]},
    )
    service = PaymentService(db_session, FeeAdapter(payment, fee))

    for _ in range(2):
        service.handle_webhook(
            provider="mercadopago",
            event_id=f"evt-{payment.id}",
            event_type="payment",
            data_id=payment.provider_payment_id or "",
            payload=webhook_payload(payment),
        )
        db_session.commit()

    assert db_session.scalar(select(func.count()).select_from(PaymentFee)) == 1
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(FinanceEvent)
            .where(FinanceEvent.event_type == "payment.approved")
        )
        == 1
    )
    stored = fee_row(db_session, payment)
    assert stored.psp_fee_cents == 34
    assert stored.fee_source == "psp_webhook"


def test_invalid_provider_values_fall_back_to_calculation(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])

    invalid = PspFee(
        method="pix",
        installments=0,
        psp_fee_cents=-7,
        psp_fee_rate_bps=-1,
        net_amount_cents=payment.amount_cents + 500,
        settlement_date=None,
        raw={},
    )
    apply_status(db_session, payment, paid_status(payment, invalid), settings=None)
    db_session.commit()

    stored = fee_row(db_session, payment)
    assert stored.method == "pix"
    assert stored.installments == 1
    assert stored.psp_fee_cents == calculate_fee(payment.amount_cents).psp_fee_cents
    assert stored.fee_source == "calculated"

    assert normalize_installments(0) == 1
    assert normalize_installments(99) == 6
    assert normalize_method("visa") == "credit_card"
    assert normalize_method("bank_transfer") == "pix"
    assert normalize_method("desconhecido", "boleto") == "boleto"


def test_pending_payment_does_not_create_fee(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])

    pending = paid_status(payment, None)
    pending = replace(pending, status="action_required", status_detail="waiting_transfer")
    assert apply_status(db_session, payment, pending) == "PENDING"
    db_session.commit()

    assert db_session.scalar(select(PaymentFee)) is None
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(FinanceEvent)
            .where(FinanceEvent.event_type == "payment.approved")
        )
        == 0
    )


def test_lower_fee_is_not_overwritten_without_explicit_reason(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])

    high = PspFee(
        method="pix",
        installments=1,
        psp_fee_cents=50,
        psp_fee_rate_bps=147,
        net_amount_cents=payment.amount_cents - 50,
        settlement_date=None,
        raw={},
    )
    low = replace(
        high, psp_fee_cents=20, psp_fee_rate_bps=59, net_amount_cents=payment.amount_cents - 20
    )
    apply_status(db_session, payment, paid_status(payment, high))
    db_session.commit()
    apply_status(db_session, payment, paid_status(payment, low))
    db_session.commit()

    stored = fee_row(db_session, payment)
    assert stored.psp_fee_cents == 50

    manual = FeeSnapshot(
        method="pix",
        installments=1,
        psp_fee_cents=20,
        psp_fee_rate_bps=59,
        net_amount_cents=payment.amount_cents - 20,
        settlement_date=None,
        fee_source="manual",
        raw=None,
    )
    upsert_fee(db_session, payment, manual, allow_lower=True, reason="contrato revisado")
    db_session.commit()
    db_session.refresh(stored)
    assert stored.psp_fee_cents == 20
    assert stored.fee_source == "manual"


def test_invalid_signature_does_not_create_fee(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = create_purchase(api, token)
    payment = purchase_payment(db_session, purchase["id"])
    fee = PspFee(
        method="pix",
        installments=1,
        psp_fee_cents=34,
        psp_fee_rate_bps=100,
        net_amount_cents=payment.amount_cents - 34,
        settlement_date=None,
        raw={},
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: FeeAdapter(payment, fee)
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr("segredo"),
    )
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = api.post(
        "/api/v1/payments/mercadopago/webhook",
        json=webhook_payload(payment),
        headers={
            "x-signature": "ts=1,v1=invalido",
            "x-request-id": "req-invalid",
        },
    )
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "invalid_webhook_signature"
    assert db_session.scalar(select(PaymentFee)) is None


def test_calculate_fee_uses_configured_tariff() -> None:
    settings = Settings(
        _env_file=None,
        environment="test",
        psp_fee_credit_card_bps=350,
        psp_fee_credit_card_fixed_cents=50,
    )
    card = calculate_fee(10_000, "credit_card", 3, settings=settings)
    assert card.psp_fee_cents == 400
    assert card.net_amount_cents == 9_600
    assert card.psp_fee_rate_bps == 400
    assert card.installments == 3
    assert card.fee_source == "calculated"

    boleto = calculate_fee(10_000, "boleto", 1, settings=settings)
    assert boleto.psp_fee_cents == 339
    assert boleto.net_amount_cents == 9_661


def _adapter_for(raw_payment: dict) -> MercadoPagoAdapter:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/payments/PAY-FEE"
        return httpx.Response(200, json=raw_payment)

    client = httpx.Client(
        base_url="https://api.mercadopago.test",
        transport=httpx.MockTransport(handler),
    )
    return MercadoPagoAdapter(
        "TEST-TOKEN",
        base_url="https://api.mercadopago.test",
        notification_url=None,
        timeout_seconds=5,
        client=client,
    )


def test_adapter_parses_mercado_pago_fee_fields() -> None:
    adapter = _adapter_for(
        {
            "id": "PAY-FEE",
            "status": "approved",
            "transaction_amount": 100.00,
            "payment_type_id": "credit_card",
            "payment_method_id": "visa",
            "installments": 3,
            "fee_details": [
                {"type": "mercadopago_fee", "amount": 3.99, "fee_payer": "collector"},
                {"type": "coupon_fee", "amount": 0.01, "fee_payer": "collector"},
            ],
            "net_received_amount": 96.00,
            "money_release_date": "2026-12-24T00:00:00.000-03:00",
        }
    )
    status = adapter.get_payment("PAY-FEE")
    assert status.amount_cents == 10_000
    assert status.fee is not None
    assert status.fee.method == "credit_card"
    assert status.fee.installments == 3
    assert status.fee.psp_fee_cents == 400
    assert status.fee.net_amount_cents == 9_600
    assert status.fee.psp_fee_rate_bps == 400
    assert status.fee.settlement_date == date(2026, 12, 24)
    assert "fee_details" in status.fee.raw
    rendered = str(status.fee.raw).lower()
    for forbidden in ("payer_email", "card_number", "cvv", "email"):
        assert forbidden not in rendered


def test_adapter_parses_fee_details_from_order() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/orders/ORD-FEE"
        return httpx.Response(
            200,
            json={
                "id": "ORD-FEE",
                "status": "processed",
                "total_amount": "34.00",
                "external_reference": "ticket_pack:abc",
                "transactions": {
                    "payments": [
                        {
                            "id": "PAY-FEE",
                            "status": "processed",
                            "payment_method": {"id": "pix", "type": "bank_transfer"},
                            "installments": 1,
                            "fee_details": [
                                {"type": "mercadopago_fee", "amount": 0.34},
                            ],
                            "net_received_amount": 33.66,
                            "money_release_date": "2026-12-10T00:00:00.000-03:00",
                        }
                    ]
                },
            },
        )

    client = httpx.Client(
        base_url="https://api.mercadopago.test",
        transport=httpx.MockTransport(handler),
    )
    adapter = MercadoPagoAdapter(
        "TEST-TOKEN",
        base_url="https://api.mercadopago.test",
        notification_url=None,
        timeout_seconds=5,
        client=client,
    )
    status = adapter.get_order("ORD-FEE")
    assert status.amount_cents == 3_400
    assert status.fee is not None
    assert status.fee.method == "bank_transfer"
    assert status.fee.installments == 1
    assert status.fee.psp_fee_cents == 34
    assert status.fee.net_amount_cents == 3_366
    assert status.fee.psp_fee_rate_bps == 100
    assert status.fee.settlement_date == date(2026, 12, 10)


def test_adapter_ignores_invalid_fee_details() -> None:
    adapter = _adapter_for(
        {
            "id": "PAY-FEE",
            "status": "approved",
            "transaction_amount": 100.00,
            "payment_type_id": "pix",
            "installments": 0,
            "fee_details": [
                {"type": "mercadopago_fee", "amount": -1},
                {"type": "mercadopago_fee", "amount": "invalido"},
            ],
            "net_received_amount": -10,
            "money_release_date": "data-invalida",
        }
    )
    status = adapter.get_payment("PAY-FEE")
    assert status.fee is not None
    assert status.fee.psp_fee_cents is None
    assert status.fee.net_amount_cents is None
    assert status.fee.installments is None
    assert status.fee.settlement_date is None

    fallback = resolve_fee(
        10_000,
        status,
        fallback_method="pix",
        settings=Settings(_env_file=None, environment="test"),
    )
    assert fallback.fee_source == "calculated"
    assert fallback.psp_fee_cents == 99
    assert fallback.net_amount_cents == 9_901
