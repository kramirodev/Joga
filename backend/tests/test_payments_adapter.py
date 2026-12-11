"""Testes do adaptador Mercado Pago e da assinatura de webhook (Fase 14A)."""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import UTC, datetime

import httpx

from app.modules.payments.adapter import (
    CheckoutPreferenceRequest,
    MercadoPagoAdapter,
    PixChargeRequest,
    SimulatorPspAdapter,
    verify_webhook_signature,
)


def test_simulator_creates_deterministic_pix_shape() -> None:
    result = SimulatorPspAdapter().create_pix_charge(
        PixChargeRequest(
            external_reference="pay-1",
            amount_cents=10000,
            description="Reserva",
            payer_email="test@example.com",
        )
    )
    assert result.provider == "simulator"
    assert result.status == "action_required"
    assert result.qr_code is not None
    assert result.qr_code_base64 is not None
    assert result.amount_cents == 10000
    assert result.external_reference == "pay-1"


def test_mercadopago_create_order_payload_and_response() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["authorization"] = request.headers.get("authorization")
        captured["idempotency"] = request.headers.get("x-idempotency-key")
        captured["payload"] = json.loads(request.content)
        return httpx.Response(
            201,
            json={
                "id": "ORD01",
                "status": "action_required",
                "status_detail": "waiting_transfer",
                "total_amount": "100.00",
                "external_reference": "pay-1",
                "transactions": {
                    "payments": [
                        {
                            "id": "PAY01",
                            "status": "action_required",
                            "payment_method": {
                                "id": "pix",
                                "type": "bank_transfer",
                                "qr_code": "000201PIX",
                                "qr_code_base64": "aW1hZ2Vt",
                                "ticket_url": "https://example.test/ticket",
                            },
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
        notification_url="https://example.test/webhook",
        timeout_seconds=5,
        client=client,
    )
    result = adapter.create_pix_charge(
        PixChargeRequest(
            external_reference="pay-1",
            amount_cents=10000,
            description="Reserva 1",
            payer_email="test@example.com",
        )
    )

    assert captured["path"] == "/v1/orders"
    assert captured["authorization"] == "Bearer TEST-TOKEN"
    assert captured["idempotency"] == "pay-1"
    payload = captured["payload"]
    assert isinstance(payload, dict)
    assert payload["total_amount"] == "100.00"
    assert payload["payer"]["email"] == "test@example.com"
    assert payload["transactions"]["payments"][0]["payment_method"]["id"] == "pix"
    assert result.provider_order_id == "ORD01"
    assert result.provider_payment_id == "PAY01"
    assert result.qr_code == "000201PIX"
    assert result.ticket_url == "https://example.test/ticket"


def test_mercadopago_parses_real_order_expiration_and_reference() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            201,
            json={
                "id": "ORD-REAL",
                "status": "action_required",
                "status_detail": "waiting_transfer",
                "total_amount": "34.00",
                "external_reference": "ticket_pack:abc",
                "transactions": {
                    "payments": [
                        {
                            "id": "PAY-REAL",
                            "status": "action_required",
                            "status_detail": "waiting_transfer",
                            "amount": "34.00",
                            "date_of_expiration": "2026-11-15T18:30:00.000-03:00",
                            "payment_method": {
                                "id": "pix",
                                "type": "bank_transfer",
                                "qr_code": "000201REAL",
                                "qr_code_base64": "cmVhbA==",
                                "ticket_url": "https://mp.example/real",
                            },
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
    result = adapter.create_pix_charge(
        PixChargeRequest(
            external_reference="ticket_pack:abc",
            amount_cents=3400,
            description="Pacote",
            payer_email="pagador@example.com",
        )
    )

    assert result.provider_order_id == "ORD-REAL"
    assert result.external_reference == "ticket_pack:abc"
    assert result.amount_cents == 3400
    assert result.status_detail == "waiting_transfer"
    assert result.expires_at == datetime(2026, 11, 15, 21, 30, tzinfo=UTC)
    assert result.qr_code_base64 == "cmVhbA=="


def test_mercadopago_get_order_maps_processed_status() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/orders/ORD01"
        return httpx.Response(
            200,
            json={
                "id": "ORD01",
                "status": "processed",
                "total_amount": "100.00",
                "external_reference": "pay-1",
                "transactions": {
                    "payments": [{"id": "PAY01", "status": "processed"}],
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
    status = adapter.get_order("ORD01")
    assert status.status == "processed"
    assert status.provider_payment_id == "PAY01"
    assert status.amount_cents == 10000
    assert status.external_reference == "pay-1"


def test_mercadopago_refund_posts_payment_refund() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["payload"] = json.loads(request.content)
        return httpx.Response(201, json={"id": "REF01", "status": "approved"})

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
    result = adapter.refund(
        provider_order_id="ORD01",
        provider_payment_id="PAY01",
        amount_cents=10000,
    )
    assert captured["path"] == "/v1/payments/PAY01/refunds"
    assert captured["payload"] == {"amount": "100.00"}
    assert result.refund_id == "REF01"
    assert result.status == "approved"


def test_webhook_signature_round_trip() -> None:
    secret = "segredo"
    timestamp = "1700000000"
    request_id = "req-1"
    data_id = "ORD01"
    manifest = f"id:{data_id.lower()};request-id:{request_id};ts:{timestamp};"
    signature = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()

    assert verify_webhook_signature(
        secret=secret,
        signature_header=f"ts={timestamp},v1={signature}",
        request_id=request_id,
        data_id=data_id,
    )
    assert not verify_webhook_signature(
        secret=secret,
        signature_header=f"ts={timestamp},v1=invalido",
        request_id=request_id,
        data_id=data_id,
    )
    assert not verify_webhook_signature(
        secret=secret,
        signature_header=None,
        request_id=request_id,
        data_id=data_id,
    )


def test_simulator_checkout_preference_is_deterministic() -> None:
    request = CheckoutPreferenceRequest(
        external_reference="catalog_v2_season_pass:abc",
        amount_cents=4_699,
        description="JOGA - Passe",
        payer_email="test@example.com",
        installments_max=3,
    )
    adapter = SimulatorPspAdapter()
    first = adapter.create_checkout_preference(request)
    second = adapter.create_checkout_preference(request)
    assert first.preference_id == second.preference_id
    assert first.init_point == second.init_point
    assert first.status == "pending"


def test_mercadopago_checkout_preference_has_no_card_data() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["idempotency"] = request.headers.get("x-idempotency-key")
        captured["payload"] = json.loads(request.content)
        return httpx.Response(
            201,
            json={
                "id": "PREF01",
                "init_point": "https://mercadopago.test/checkout/PREF01",
                "sandbox_init_point": "https://sandbox.test/checkout/PREF01",
            },
        )

    client = httpx.Client(
        base_url="https://api.mercadopago.test",
        transport=httpx.MockTransport(handler),
    )
    adapter = MercadoPagoAdapter(
        "TEST-TOKEN",
        base_url="https://api.mercadopago.test",
        notification_url="https://example.test/webhook",
        timeout_seconds=5,
        client=client,
    )
    back_url = "https://example.test/app/catalog"
    result = adapter.create_checkout_preference(
        CheckoutPreferenceRequest(
            external_reference="catalog_v2_season_pass:abc",
            amount_cents=4_699,
            description="JOGA - Passe",
            payer_email="test@example.com",
            installments_max=3,
            back_urls={"success": back_url, "failure": back_url, "pending": back_url},
        )
    )

    assert captured["path"] == "/checkout/preferences"
    assert captured["idempotency"] == "catalog_v2_season_pass:abc"
    payload = captured["payload"]
    assert isinstance(payload, dict)
    assert payload["items"][0]["unit_price"] == 46.99
    assert payload["payment_methods"]["installments"] == 3
    assert payload["notification_url"] == "https://example.test/webhook"
    assert payload["back_urls"]["success"] == back_url
    assert payload["auto_return"] == "approved"
    rendered = json.dumps(payload).lower()
    for forbidden in ("card_number", "cvv", "security_code", "cardholder"):
        assert forbidden not in rendered
    assert result.preference_id == "PREF01"
    assert result.init_point.startswith("https://mercadopago.test/")


def test_mercadopago_preference_uses_numeric_unit_price() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["payload"] = json.loads(request.content)
        return httpx.Response(
            201,
            json={
                "id": "PREF-1",
                "init_point": "https://mp.test/checkout/PREF-1",
                "sandbox_init_point": "https://mp.test/sandbox/PREF-1",
            },
        )

    client = httpx.Client(
        base_url="https://api.mercadopago.test",
        transport=httpx.MockTransport(handler),
    )
    adapter = MercadoPagoAdapter(
        "TEST-TOKEN",
        base_url="https://api.mercadopago.test",
        notification_url="https://example.test/webhook",
        timeout_seconds=5,
        client=client,
    )
    adapter.create_checkout_preference(
        CheckoutPreferenceRequest(
            external_reference="season_pass:abc",
            amount_cents=4250,
            description="JOGA - Passe de Elite - temporada",
            payer_email="test@example.com",
            installments_max=1,
            metadata={"kind": "season_pass"},
            back_urls={"success": "https://example.test/back"},
        )
    )

    assert captured["path"] == "/checkout/preferences"
    payload = captured["payload"]
    assert isinstance(payload, dict)
    item = payload["items"][0]
    assert item["unit_price"] == 42.5
    assert isinstance(item["unit_price"], (int, float))
