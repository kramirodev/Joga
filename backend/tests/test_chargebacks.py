"""Chargebacks de cartão: webhook, idempotência, eventos e sem PII (§2.6)."""

from __future__ import annotations

import hashlib
import hmac
import uuid
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.finance.models import FinanceEvent
from app.modules.payments.adapter import (
    MercadoPagoAdapter,
    ProviderChargeback,
    SimulatorPspAdapter,
)
from app.modules.payments.chargebacks import (
    ChargebackStatusInvalid,
    apply_chargeback,
    normalize_chargeback_status,
    resolve_chargeback_status,
)
from app.modules.payments.dependency import get_psp_adapter
from app.modules.payments.models import Chargeback, PspWebhookEvent, PurchasePayment
from app.modules.payments.purchase import payment_for
from tests.helpers_results import make_token, make_user

SECRET = "segredo"


def api_client(client: TestClient, db_session: Session) -> TestClient:
    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return client


def webhook_signature(timestamp: str, request_id: str, data_id: str) -> str:
    manifest = f"id:{data_id};request-id:{request_id};ts:{timestamp};"
    digest = hmac.new(SECRET.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return f"ts={timestamp},v1={digest}"


def chargeback_payload(case_id: str, event_id: str) -> dict:
    return {
        "id": event_id,
        "type": "chargebacks",
        "action": "chargeback.updated",
        "data": {"id": case_id},
    }


def post_chargeback(
    api: TestClient,
    case_id: str,
    *,
    event_id: str,
    signature: str | None = None,
) -> httpx.Response:
    return api.post(
        "/api/v1/payments/mercadopago/webhook",
        json=chargeback_payload(case_id, event_id),
        headers={
            "x-signature": signature or webhook_signature("1", f"req-{event_id}", case_id),
            "x-request-id": f"req-{event_id}",
        },
    )


class ChargebackAdapter(SimulatorPspAdapter):
    """PSP fake: devolve o caso configurado e conta consultas."""

    def __init__(self, cases: dict[str, ProviderChargeback]) -> None:
        self.cases = cases
        self.calls = 0

    def get_chargeback(self, provider_case_id: str) -> ProviderChargeback:
        self.calls += 1
        return self.cases[provider_case_id]


def provider_chargeback(
    case_id: str,
    payment: PurchasePayment,
    *,
    status: str = "in_process",
    resolution_status: str | None = None,
    amount_cents: int | None = None,
    closed_at: datetime | None = None,
) -> ProviderChargeback:
    raw = {
        "id": case_id,
        "status": status,
        "amount": (amount_cents if amount_cents is not None else payment.amount_cents) / 100,
        "currency": "BRL",
        "date_created": "2026-12-01T12:00:00.000-03:00",
        "payments": [{"id": payment.provider_payment_id, "status": "approved"}],
        "payer": {"email": "jogador@example.com", "name": "Jogador Teste"},
        "card_number": "4111111111111111",
        "resolution": (
            {"status": resolution_status, "reason": "evidência apresentada"}
            if resolution_status is not None
            else None
        ),
    }
    return ProviderChargeback(
        provider="mercadopago",
        provider_case_id=case_id,
        provider_payment_id=payment.provider_payment_id,
        status=status,
        resolution_status=resolution_status,
        amount_cents=amount_cents,
        reason="evidência apresentada",
        opened_at=datetime(2026, 12, 1, 15, 0, tzinfo=UTC),
        closed_at=closed_at,
        raw=raw,
    )


def create_purchase_payment(
    db_session: Session, *, provider_payment_id: str = "PAY-CB"
) -> PurchasePayment:
    user_id = make_user(db_session)
    payment = PurchasePayment(
        user_id=user_id,
        kind="ticket_pack",
        reference_id=uuid.uuid4(),
        amount_cents=3400,
        provider="mercadopago",
        provider_payment_id=provider_payment_id,
    )
    db_session.add(payment)
    db_session.commit()
    return payment


def event_count(session: Session, event_type: str | None = None) -> int:
    statement = select(func.count()).select_from(FinanceEvent)
    if event_type is not None:
        statement = statement.where(FinanceEvent.event_type == event_type)
    return int(session.scalar(statement) or 0)


def test_webhook_open_creates_chargeback_and_safe_event(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    user_id = make_user(db_session)
    token = make_token(db_session, user_id)
    purchase = api.post(
        "/api/v1/me/tickets/purchases",
        headers={"Authorization": f"Bearer {token}"},
        json={"pack_code": "pequeno"},
    )
    assert purchase.status_code == 201, purchase.text
    payment = payment_for(db_session, "ticket_pack", uuid.UUID(purchase.json()["id"]))
    assert payment is not None

    adapter = ChargebackAdapter({"CB-1": provider_chargeback("CB-1", payment)})
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr(SECRET),
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = post_chargeback(api, "CB-1", event_id="evt-cb-open")
    assert response.status_code == 200, response.text

    row = db_session.scalar(select(Chargeback).where(Chargeback.provider_case_id == "CB-1"))
    assert row is not None
    assert row.payment_id == payment.id
    assert row.status == "OPEN"
    assert row.amount_cents == payment.amount_cents
    assert row.reason == "evidência apresentada"
    assert row.opened_at is not None
    assert row.closed_at is None
    assert row.raw is not None
    rendered = str(row.raw).lower()
    for forbidden in ("jogador@example.com", "4111111111111111", "card_number", "payer"):
        assert forbidden not in rendered

    event = db_session.scalar(
        select(FinanceEvent).where(FinanceEvent.event_type == "chargeback.opened")
    )
    assert event is not None
    assert event.ref_id == row.id
    assert event.ref_type == "chargeback"
    assert event.amount_cents == payment.amount_cents
    assert event.event_metadata["payment_id"] == str(payment.id)
    assert event.event_metadata["status"] == "OPEN"
    assert event.event_metadata["provider_case_id"] == "CB-1"
    assert event.event_metadata["amount_cents"] == payment.amount_cents


def test_webhook_won_updates_same_case_and_replay_does_not_duplicate(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    payment = create_purchase_payment(db_session)
    adapter = ChargebackAdapter({"CB-2": provider_chargeback("CB-2", payment)})
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr(SECRET),
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    client.app.dependency_overrides[get_settings] = lambda: settings

    opened = post_chargeback(api, "CB-2", event_id="evt-cb-open-2")
    assert opened.status_code == 200, opened.text

    adapter.cases["CB-2"] = provider_chargeback(
        "CB-2",
        payment,
        status="closed",
        resolution_status="won",
        closed_at=datetime(2026, 12, 5, 15, 0, tzinfo=UTC),
    )
    won = post_chargeback(api, "CB-2", event_id="evt-cb-won")
    assert won.status_code == 200, won.text

    assert db_session.scalar(select(func.count()).select_from(Chargeback)) == 1
    row = db_session.scalar(select(Chargeback).where(Chargeback.provider_case_id == "CB-2"))
    assert row is not None
    assert row.status == "WON"
    assert row.closed_at is not None
    assert event_count(db_session, "chargeback.opened") == 1
    assert event_count(db_session, "chargeback.won") == 1
    assert event_count(db_session, "chargeback.lost") == 0

    calls_before_replay = adapter.calls
    replay = post_chargeback(api, "CB-2", event_id="evt-cb-won")
    assert replay.status_code == 200, replay.text
    assert adapter.calls == calls_before_replay
    assert db_session.scalar(select(func.count()).select_from(Chargeback)) == 1
    assert event_count(db_session, "chargeback.won") == 1


def test_webhook_lost_emits_lost_event(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    payment = create_purchase_payment(db_session)
    adapter = ChargebackAdapter({"CB-3": provider_chargeback("CB-3", payment)})
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr(SECRET),
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    client.app.dependency_overrides[get_settings] = lambda: settings

    assert post_chargeback(api, "CB-3", event_id="evt-cb-open-3").status_code == 200
    adapter.cases["CB-3"] = provider_chargeback(
        "CB-3",
        payment,
        status="closed",
        resolution_status="lost",
        closed_at=datetime(2026, 12, 6, 15, 0, tzinfo=UTC),
    )
    assert post_chargeback(api, "CB-3", event_id="evt-cb-lost").status_code == 200

    row = db_session.scalar(select(Chargeback).where(Chargeback.provider_case_id == "CB-3"))
    assert row is not None
    assert row.status == "LOST"
    assert event_count(db_session, "chargeback.lost") == 1


def test_invalid_status_fails_webhook_without_creating_chargeback(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    payment = create_purchase_payment(db_session)
    adapter = ChargebackAdapter(
        {"CB-4": provider_chargeback("CB-4", payment, status="status_estranho")}
    )
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr(SECRET),
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = post_chargeback(api, "CB-4", event_id="evt-cb-invalid")
    assert response.status_code == 500, response.text
    assert response.json()["detail"]["code"] == "webhook_processing_failed"
    assert db_session.scalar(select(Chargeback)) is None

    webhook = db_session.scalar(
        select(PspWebhookEvent).where(PspWebhookEvent.provider_event_id == "evt-cb-invalid")
    )
    assert webhook is not None
    assert webhook.processed_at is None
    assert webhook.last_error == "ChargebackStatusInvalid"
    assert webhook.next_attempt_at is not None


def test_unknown_payment_marks_webhook_processed_without_chargeback(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    payment = create_purchase_payment(db_session)
    unknown = replace(
        provider_chargeback("CB-5", payment),
        provider_payment_id="PAY-DESCONHECIDO",
    )
    adapter = ChargebackAdapter({"CB-5": unknown})
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr(SECRET),
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = post_chargeback(api, "CB-5", event_id="evt-cb-unknown")
    assert response.status_code == 200, response.text
    assert db_session.scalar(select(Chargeback)) is None

    webhook = db_session.scalar(
        select(PspWebhookEvent).where(PspWebhookEvent.provider_event_id == "evt-cb-unknown")
    )
    assert webhook is not None
    assert webhook.processed_at is not None
    assert webhook.last_error == "chargeback_payment_not_found"


def test_invalid_signature_does_not_create_chargeback(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    payment = create_purchase_payment(db_session)
    adapter = ChargebackAdapter({"CB-6": provider_chargeback("CB-6", payment)})
    settings = Settings(
        _env_file=None,
        environment="test",
        mercado_pago_webhook_secret=SecretStr(SECRET),
    )
    client.app.dependency_overrides[get_psp_adapter] = lambda: adapter
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = post_chargeback(
        api,
        "CB-6",
        event_id="evt-cb-signature",
        signature="ts=1,v1=invalido",
    )
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "invalid_webhook_signature"
    assert db_session.scalar(select(Chargeback)) is None
    assert adapter.calls == 0


def test_apply_chargeback_is_idempotent_and_keeps_terminal_outcome(
    db_session: Session,
) -> None:
    payment = create_purchase_payment(db_session, provider_payment_id="PAY-IDEMP")
    opened = provider_chargeback("CB-7", payment)
    apply_chargeback(db_session, opened)
    db_session.commit()

    won = provider_chargeback(
        "CB-7",
        payment,
        status="closed",
        resolution_status="won",
        closed_at=datetime(2026, 12, 5, 15, 0, tzinfo=UTC),
    )
    apply_chargeback(db_session, won)
    db_session.commit()

    stale_replay = provider_chargeback("CB-7", payment)
    row = apply_chargeback(db_session, stale_replay)
    db_session.commit()

    assert row.status == "WON"
    assert row.closed_at is not None
    assert db_session.scalar(select(func.count()).select_from(Chargeback)) == 1
    assert event_count(db_session, "chargeback.opened") == 1
    assert event_count(db_session, "chargeback.won") == 1


def test_apply_chargeback_rejects_invalid_status(db_session: Session) -> None:
    payment = create_purchase_payment(db_session, provider_payment_id="PAY-STATUS")
    broken = provider_chargeback("CB-8", payment, status="unknown_status")
    with pytest.raises(ChargebackStatusInvalid):
        apply_chargeback(db_session, broken)
    assert db_session.scalar(select(Chargeback)) is None


def test_status_mapping_accepts_provider_vocabulary() -> None:
    assert normalize_chargeback_status("in_process") == "OPEN"
    assert normalize_chargeback_status("won") == "WON"
    assert normalize_chargeback_status("LOST") == "LOST"
    assert normalize_chargeback_status("closed") == "CLOSED"
    assert normalize_chargeback_status("desconhecido") is None
    assert resolve_chargeback_status("closed", "won") == "WON"
    assert resolve_chargeback_status("closed", "lost") == "LOST"
    assert resolve_chargeback_status("closed", None) == "CLOSED"
    assert resolve_chargeback_status("in_process", "pending") == "OPEN"
    assert resolve_chargeback_status("desconhecido", "closed") == "CLOSED"
    assert resolve_chargeback_status("desconhecido", "desconhecido") is None


def test_adapter_parses_mercado_pago_chargeback_resource() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chargebacks/CB-123"
        return httpx.Response(
            200,
            json={
                "id": "CB-123",
                "status": "closed",
                "amount": 34.0,
                "currency": "BRL",
                "date_created": "2026-12-01T15:00:00.000-03:00",
                "date_closed": "2026-12-05T15:00:00.000-03:00",
                "payments": [{"id": "PAY-123", "status": "approved"}],
                "payer": {"email": "jogador@example.com"},
                "resolution": {"status": "won", "reason": "evidência aceita"},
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
    case = adapter.get_chargeback("CB-123")
    assert case.provider_case_id == "CB-123"
    assert case.provider_payment_id == "PAY-123"
    assert case.status == "closed"
    assert case.resolution_status == "won"
    assert case.amount_cents == 3_400
    assert case.reason == "evidência aceita"
    assert case.opened_at is not None
    assert case.closed_at is not None
    assert resolve_chargeback_status(case.status, case.resolution_status) == "WON"
