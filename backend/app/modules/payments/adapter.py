"""Adaptadores de PSP: simulador local e Mercado Pago Orders API (Fase 14A)."""

from __future__ import annotations

import hashlib
import hmac
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Protocol

import httpx

from app.core.config import Settings, get_settings

logger = logging.getLogger("joga.payments")


def _mp_cause_codes(response: httpx.Response) -> str:
    """Codigos de causa do erro do Mercado Pago, sem corpo nem PII."""

    try:
        data = response.json()
    except ValueError:
        return ""
    causes = data.get("cause") or []
    codes = [
        str(item.get("code")) for item in causes if isinstance(item, dict) and item.get("code")
    ]
    if codes:
        return ",".join(codes)
    return str(data.get("error") or "")


class PspError(Exception):
    """Erro base de comunicação com o PSP."""


class PspUnavailable(PspError):
    """PSP indisponível ou credenciais ausentes."""


class PspInvalidResponse(PspError):
    """Resposta do PSP fora do contrato esperado."""


@dataclass(frozen=True)
class PixChargeRequest:
    """Dados mínimos para criar uma cobrança Pix por participante."""

    external_reference: str
    amount_cents: int
    description: str
    payer_email: str
    expiration_minutes: int = 30
    metadata: dict[str, Any] | None = None


@dataclass(frozen=True)
class PixChargeResult:
    """Cobrança Pix criada no PSP."""

    provider: str
    provider_order_id: str
    provider_payment_id: str | None
    status: str
    status_detail: str | None
    qr_code: str | None
    qr_code_base64: str | None
    ticket_url: str | None
    expires_at: datetime | None
    amount_cents: int
    external_reference: str
    raw: dict[str, Any]


@dataclass(frozen=True)
class PspFee:
    """Tarifa e líquido informados pelo PSP para um pagamento.

    ``raw`` guarda apenas o recorte necessário para auditoria
    (``fee_details``/``net_received_amount``/``money_release_date``), nunca o
    payload completo com dados do pagador.
    """

    method: str | None
    installments: int | None
    psp_fee_cents: int | None
    psp_fee_rate_bps: int | None
    net_amount_cents: int | None
    settlement_date: date | None
    raw: dict[str, Any]


@dataclass(frozen=True)
class ProviderStatus:
    """Status atual de uma ordem/pagamento no PSP."""

    provider: str
    provider_order_id: str
    provider_payment_id: str | None
    status: str
    status_detail: str | None
    amount_cents: int | None
    external_reference: str | None
    raw: dict[str, Any]
    fee: PspFee | None = None


@dataclass(frozen=True)
class ProviderChargeback:
    """Caso de chargeback consultado no PSP, sem PII do portador."""

    provider: str
    provider_case_id: str
    provider_payment_id: str | None
    status: str
    resolution_status: str | None
    amount_cents: int | None
    reason: str | None
    opened_at: datetime | None
    closed_at: datetime | None
    raw: dict[str, Any]


@dataclass(frozen=True)
class RefundResult:
    """Resultado de um estorno no PSP."""

    provider: str
    refund_id: str | None
    status: str
    amount_cents: int
    raw: dict[str, Any]


@dataclass(frozen=True)
class CheckoutPreferenceRequest:
    """Dados mínimos do Checkout Pro. Nunca inclui dado cru de cartão."""

    external_reference: str
    amount_cents: int
    description: str
    payer_email: str | None
    installments_max: int = 1
    metadata: dict[str, Any] | None = None
    back_urls: dict[str, str] | None = None


@dataclass(frozen=True)
class CheckoutPreferenceResult:
    """Preference criada no PSP; o cartão é digitado apenas no domínio dele."""

    provider: str
    preference_id: str
    init_point: str
    sandbox_init_point: str | None
    status: str
    raw: dict[str, Any]


class PspAdapter(Protocol):
    """Contrato mínimo para cobrança Pix, cartão e consulta de status."""

    provider_name: str

    def create_pix_charge(self, request: PixChargeRequest) -> PixChargeResult: ...

    def create_checkout_preference(
        self, request: CheckoutPreferenceRequest
    ) -> CheckoutPreferenceResult: ...

    def get_order(self, provider_order_id: str) -> ProviderStatus: ...

    def get_payment(self, provider_payment_id: str) -> ProviderStatus: ...

    def refund(
        self,
        *,
        provider_order_id: str,
        provider_payment_id: str | None,
        amount_cents: int,
    ) -> RefundResult: ...


class SimulatorPspAdapter:
    """PSP simulado, sem rede, para desenvolvimento e CI."""

    provider_name = "simulator"

    def create_pix_charge(self, request: PixChargeRequest) -> PixChargeResult:
        order_id = f"SIM-{uuid.uuid4().hex.upper()}"
        payment_id = f"SIMPAY-{uuid.uuid4().hex.upper()}"
        return PixChargeResult(
            provider=self.provider_name,
            provider_order_id=order_id,
            provider_payment_id=payment_id,
            status="action_required",
            status_detail="waiting_transfer",
            qr_code=f"000201SIMULADO{order_id}",
            qr_code_base64="c2ltdWxhZG9y",
            ticket_url=None,
            expires_at=datetime.now(UTC) + timedelta(minutes=request.expiration_minutes),
            amount_cents=request.amount_cents,
            external_reference=request.external_reference,
            raw={"simulated": True, "external_reference": request.external_reference},
        )

    def get_order(self, provider_order_id: str) -> ProviderStatus:
        return ProviderStatus(
            provider=self.provider_name,
            provider_order_id=provider_order_id,
            provider_payment_id=None,
            status="action_required",
            status_detail="waiting_transfer",
            amount_cents=None,
            external_reference=None,
            raw={"simulated": True},
        )

    def create_checkout_preference(
        self, request: CheckoutPreferenceRequest
    ) -> CheckoutPreferenceResult:
        """Preference fake determinística; não existe checkout real no simulador."""

        digest = hashlib.sha256(request.external_reference.encode("utf-8")).hexdigest()
        preference_id = f"SIM-PREF-{digest[:12].upper()}"
        return CheckoutPreferenceResult(
            provider=self.provider_name,
            preference_id=preference_id,
            init_point=f"https://simulator.invalid/checkout/{preference_id}",
            sandbox_init_point=f"https://sandbox.simulator.invalid/checkout/{preference_id}",
            status="pending",
            raw={
                "simulated": True,
                "external_reference": request.external_reference,
                "installments": request.installments_max,
            },
        )

    def get_payment(self, provider_payment_id: str) -> ProviderStatus:
        return ProviderStatus(
            provider=self.provider_name,
            provider_order_id=provider_payment_id,
            provider_payment_id=provider_payment_id,
            status="action_required",
            status_detail="waiting_transfer",
            amount_cents=None,
            external_reference=None,
            raw={"simulated": True},
        )

    def get_chargeback(self, provider_case_id: str) -> ProviderChargeback:
        """O simulador não simula contestação de cartão; falha explícita."""

        raise PspUnavailable("simulador não possui chargeback")

    def refund(
        self,
        *,
        provider_order_id: str,
        provider_payment_id: str | None,
        amount_cents: int,
    ) -> RefundResult:
        return RefundResult(
            provider=self.provider_name,
            refund_id=f"SIMREF-{uuid.uuid4().hex.upper()}",
            status="processed",
            amount_cents=amount_cents,
            raw={"simulated": True, "order_id": provider_order_id},
        )


class MercadoPagoAdapter:
    """Mercado Pago Orders API (Pix) para o protótipo com jogadores reais.

    Sem split nesta fase. O token é o da conta do ambiente (produção ou teste);
    cobrança real exige configuração completa, CNPJ/MEI e revisão jurídica
    (ADR 0048). O ledger interno continua sendo a fonte de direitos.
    """

    provider_name = "mercadopago"

    def __init__(
        self,
        access_token: str,
        *,
        base_url: str,
        notification_url: str | None,
        timeout_seconds: int,
        client: httpx.Client | None = None,
    ) -> None:
        if not access_token:
            raise PspUnavailable("token do Mercado Pago ausente")
        self.base_url = base_url.rstrip("/")
        self.notification_url = notification_url
        self._headers = {
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        self._client = client or httpx.Client(
            base_url=self.base_url,
            timeout=timeout_seconds,
            headers=self._headers,
        )

    def close(self) -> None:
        self._client.close()

    def create_pix_charge(self, request: PixChargeRequest) -> PixChargeResult:
        payload: dict[str, Any] = {
            "type": "online",
            "total_amount": _amount_string(request.amount_cents),
            "external_reference": request.external_reference,
            "processing_mode": "automatic",
            "transactions": {
                "payments": [
                    {
                        "amount": _amount_string(request.amount_cents),
                        "payment_method": {"id": "pix", "type": "bank_transfer"},
                        "expiration_time": f"PT{request.expiration_minutes}M",
                    }
                ]
            },
            "payer": {"email": request.payer_email},
        }
        if request.description:
            payload["description"] = request.description
        if request.metadata:
            payload["metadata"] = request.metadata
        headers = {**self._headers, "X-Idempotency-Key": request.external_reference}
        try:
            response = self._client.post("/v1/orders", json=payload, headers=headers)
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            logger.warning(
                "mercadopago order status=%s causes=%s",
                exc.response.status_code,
                _mp_cause_codes(exc.response),
            )
            raise PspUnavailable("falha ao criar ordem no Mercado Pago") from exc
        except httpx.HTTPError as exc:
            logger.warning("mercadopago order transport=%s", type(exc).__name__)
            raise PspUnavailable("falha ao criar ordem no Mercado Pago") from exc
        try:
            return _parse_order(response.json(), request)
        except (KeyError, TypeError, ValueError) as exc:
            raise PspInvalidResponse("resposta inválida do Mercado Pago") from exc

    def create_checkout_preference(
        self, request: CheckoutPreferenceRequest
    ) -> CheckoutPreferenceResult:
        """Cria uma preference do Checkout Pro; o cartão fica no domínio do MP."""

        payload: dict[str, Any] = {
            "items": [
                {
                    "id": request.external_reference,
                    "title": request.description[:256],
                    "quantity": 1,
                    "currency_id": "BRL",
                    "unit_price": round(request.amount_cents / 100, 2),
                }
            ],
            "external_reference": request.external_reference,
            "payment_methods": {"installments": request.installments_max},
        }
        if request.payer_email:
            payload["payer"] = {"email": request.payer_email}
        if self.notification_url:
            payload["notification_url"] = self.notification_url
        if request.back_urls:
            payload["back_urls"] = request.back_urls
            payload["auto_return"] = "approved"
        if request.metadata:
            payload["metadata"] = request.metadata
        headers = {**self._headers, "X-Idempotency-Key": request.external_reference}
        try:
            response = self._client.post("/checkout/preferences", json=payload, headers=headers)
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            logger.warning(
                "mercadopago preference status=%s causes=%s",
                exc.response.status_code,
                _mp_cause_codes(exc.response),
            )
            raise PspUnavailable("falha ao criar preference no Mercado Pago") from exc
        except httpx.HTTPError as exc:
            logger.warning("mercadopago preference transport=%s", type(exc).__name__)
            raise PspUnavailable("falha ao criar preference no Mercado Pago") from exc
        try:
            raw = response.json()
            preference_id = str(raw["id"])
            init_point = str(raw["init_point"])
            sandbox = raw.get("sandbox_init_point")
            return CheckoutPreferenceResult(
                provider="mercadopago",
                preference_id=preference_id,
                init_point=init_point,
                sandbox_init_point=str(sandbox) if sandbox else None,
                status="pending",
                raw=raw,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise PspInvalidResponse("resposta de preference inválida do Mercado Pago") from exc

    def get_order(self, provider_order_id: str) -> ProviderStatus:
        try:
            response = self._client.get(f"/v1/orders/{provider_order_id}", headers=self._headers)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise PspUnavailable("falha ao consultar ordem no Mercado Pago") from exc
        try:
            return _parse_status(response.json())
        except (KeyError, TypeError, ValueError) as exc:
            raise PspInvalidResponse("resposta inválida do Mercado Pago") from exc

    def get_payment(self, provider_payment_id: str) -> ProviderStatus:
        try:
            response = self._client.get(
                f"/v1/payments/{provider_payment_id}", headers=self._headers
            )
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise PspUnavailable("falha ao consultar pagamento no Mercado Pago") from exc
        try:
            return _parse_payment_status(response.json())
        except (KeyError, TypeError, ValueError) as exc:
            raise PspInvalidResponse("resposta inválida do Mercado Pago") from exc

    def get_chargeback(self, provider_case_id: str) -> ProviderChargeback:
        """Consulta o caso de chargeback no Mercado Pago (``/v1/chargebacks``)."""

        try:
            response = self._client.get(
                f"/v1/chargebacks/{provider_case_id}", headers=self._headers
            )
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise PspUnavailable("falha ao consultar chargeback no Mercado Pago") from exc
        try:
            return _parse_chargeback(response.json(), provider_case_id)
        except (KeyError, TypeError, ValueError) as exc:
            raise PspInvalidResponse("resposta de chargeback inválida do Mercado Pago") from exc

    def refund(
        self,
        *,
        provider_order_id: str,
        provider_payment_id: str | None,
        amount_cents: int,
    ) -> RefundResult:
        if provider_payment_id is None:
            raise PspUnavailable("pagamento do Mercado Pago sem identificador para estorno")
        try:
            response = self._client.post(
                f"/v1/payments/{provider_payment_id}/refunds",
                json={"amount": _amount_string(amount_cents)},
                headers=self._headers,
            )
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise PspUnavailable("falha ao estornar no Mercado Pago") from exc
        try:
            raw = response.json()
            return RefundResult(
                provider="mercadopago",
                refund_id=str(raw["id"]) if raw.get("id") else None,
                status=str(raw.get("status") or "unknown"),
                amount_cents=amount_cents,
                raw=raw,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise PspInvalidResponse("resposta de estorno inválida do Mercado Pago") from exc


def _parse_order(raw: dict[str, Any], request: PixChargeRequest) -> PixChargeResult:
    payments = (raw.get("transactions") or {}).get("payments") or []
    payment = payments[0] if payments else {}
    payment_method = payment.get("payment_method") or {}
    status = str(raw.get("status") or payment.get("status") or "action_required")
    status_detail = raw.get("status_detail") or payment.get("status_detail")
    order_id = str(raw["id"])
    provider_payment_id = str(payment["id"]) if payment.get("id") else None
    total = raw.get("total_amount") or payment.get("amount")
    expires_at = _parse_expiration(
        payment.get("date_of_expiration") or raw.get("date_of_expiration")
    )
    if expires_at is None:
        expires_at = datetime.now(UTC) + timedelta(minutes=request.expiration_minutes)
    return PixChargeResult(
        provider="mercadopago",
        provider_order_id=order_id,
        provider_payment_id=provider_payment_id,
        status=status,
        status_detail=str(status_detail) if status_detail else None,
        qr_code=payment_method.get("qr_code"),
        qr_code_base64=payment_method.get("qr_code_base64"),
        ticket_url=payment_method.get("ticket_url"),
        expires_at=expires_at,
        amount_cents=_amount_cents(total) if total is not None else request.amount_cents,
        external_reference=str(raw.get("external_reference") or request.external_reference),
        raw=raw,
    )


def _parse_status(raw: dict[str, Any]) -> ProviderStatus:
    payments = (raw.get("transactions") or {}).get("payments") or []
    payment = payments[0] if payments else {}
    total = raw.get("total_amount") or payment.get("amount")
    amount_cents = _amount_cents(total) if total is not None else None
    return ProviderStatus(
        provider="mercadopago",
        provider_order_id=str(raw["id"]),
        provider_payment_id=str(payment["id"]) if payment.get("id") else None,
        status=str(raw.get("status") or payment.get("status") or "unknown"),
        status_detail=raw.get("status_detail") or payment.get("status_detail"),
        amount_cents=amount_cents,
        external_reference=raw.get("external_reference"),
        raw=raw,
        fee=_parse_fee(payment, amount_cents),
    )


def _parse_payment_status(raw: dict[str, Any]) -> ProviderStatus:
    total = raw.get("transaction_amount")
    amount_cents = _amount_cents(total) if total is not None else None
    return ProviderStatus(
        provider="mercadopago",
        provider_order_id=str(raw.get("order_id") or raw["id"]),
        provider_payment_id=str(raw["id"]),
        status=str(raw.get("status") or "unknown"),
        status_detail=raw.get("status_detail"),
        amount_cents=amount_cents,
        external_reference=raw.get("external_reference"),
        raw=raw,
        fee=_parse_fee(raw, amount_cents),
    )


def _parse_chargeback(raw: dict[str, Any], provider_case_id: str) -> ProviderChargeback:
    """Lê o recurso de chargeback do MP preservando apenas dados não sensíveis."""

    payments = raw.get("payments") or []
    payment_id: Any = None
    if isinstance(payments, list) and payments:
        first = payments[0]
        if isinstance(first, dict):
            payment_id = first.get("id") or first.get("payment_id")
        else:
            payment_id = first

    resolution = raw.get("resolution")
    resolution_status: Any = None
    resolution_reason: Any = None
    if isinstance(resolution, dict):
        resolution_status = resolution.get("status")
        resolution_reason = resolution.get("reason")

    amount = raw.get("amount")
    if amount is None:
        amount = raw.get("transaction_amount")

    return ProviderChargeback(
        provider="mercadopago",
        provider_case_id=str(raw.get("id") or provider_case_id),
        provider_payment_id=str(payment_id) if payment_id is not None else None,
        status=str(raw.get("status") or "unknown"),
        resolution_status=str(resolution_status) if resolution_status is not None else None,
        amount_cents=_money_to_cents(amount) if amount is not None else None,
        reason=str(resolution_reason or raw.get("reason") or raw.get("reason_code") or "") or None,
        opened_at=_parse_expiration(raw.get("date_created")),
        closed_at=_parse_expiration(raw.get("date_closed") or raw.get("date_resolved")),
        raw=raw,
    )


def _parse_fee(payment: dict[str, Any], gross_cents: int | None) -> PspFee | None:
    """Extrai tarifa/líquido do MP sem propagar valores inválidos.

    O líquido é a fonte mais confiável: ``fee = bruto - líquido``. Quando ele
    falta, soma-se ``fee_details``. Valores negativos ou acima do bruto são
    ignorados para que o chamador aplique a tarifa calculada.
    """

    fee_details = _valid_fee_details(payment.get("fee_details"))
    fee_from_details = (
        sum(detail["amount_cents"] for detail in fee_details) if fee_details else None
    )
    net_cents = _money_to_cents(payment.get("net_received_amount"))
    settlement = _parse_release_date(payment.get("money_release_date"))
    payment_method = payment.get("payment_method")
    if isinstance(payment_method, dict):
        method_value = payment_method.get("type") or payment_method.get("id")
    else:
        method_value = payment.get("payment_type_id") or payment.get("payment_method_id")
    method = str(method_value) if method_value else None
    installments = _positive_int(payment.get("installments"))

    fee_cents: int | None = None
    if gross_cents is not None and gross_cents >= 0:
        if net_cents is not None and 0 <= net_cents <= gross_cents:
            fee_cents = gross_cents - net_cents
        elif fee_from_details is not None and 0 <= fee_from_details <= gross_cents:
            fee_cents = fee_from_details
    elif fee_from_details is not None:
        fee_cents = fee_from_details

    if (
        fee_cents is None
        and net_cents is None
        and method is None
        and installments is None
        and settlement is None
    ):
        return None

    rate_bps = _rate_bps(fee_cents, gross_cents)
    return PspFee(
        method=method,
        installments=installments,
        psp_fee_cents=fee_cents,
        psp_fee_rate_bps=rate_bps,
        net_amount_cents=net_cents if fee_cents is not None else None,
        settlement_date=settlement,
        raw={
            "fee_details": fee_details,
            "net_received_amount": payment.get("net_received_amount"),
            "money_release_date": payment.get("money_release_date"),
            "payment_method": payment.get("payment_type_id") or method,
            "installments": installments,
        },
    )


def _valid_fee_details(value: Any) -> list[dict[str, Any]]:
    """Mantém só detalhes com valor monetário válido e sem PII."""

    if not isinstance(value, list):
        return []
    details: list[dict[str, Any]] = []
    for item in value[:20]:
        if not isinstance(item, dict):
            continue
        amount_cents = _money_to_cents(item.get("amount"))
        if amount_cents is None:
            continue
        details.append(
            {
                "type": str(item.get("type") or "unknown")[:40],
                "fee_payer": str(item.get("fee_payer") or "")[:20] or None,
                "amount_cents": amount_cents,
            }
        )
    return details


def _money_to_cents(value: Any) -> int | None:
    """Converte dinheiro do PSP em centavos; inválido vira ``None``."""

    if value is None or isinstance(value, bool):
        return None
    try:
        amount = float(value)
    except (TypeError, ValueError):
        return None
    if amount != amount or amount in {float("inf"), float("-inf")} or amount < 0:
        return None
    return round(amount * 100)


def _positive_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _rate_bps(fee_cents: int | None, gross_cents: int | None) -> int | None:
    if fee_cents is None or gross_cents is None or gross_cents <= 0:
        return None
    return (fee_cents * 10_000 + gross_cents // 2) // gross_cents


def _parse_release_date(value: Any) -> date | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return parsed.date()


def _amount_string(cents: int) -> str:
    return f"{cents / 100:.2f}"


def _parse_expiration(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _amount_cents(value: Any) -> int:
    return round(float(value) * 100)


def verify_webhook_signature(
    *,
    secret: str,
    signature_header: str | None,
    request_id: str | None,
    data_id: str | None,
) -> bool:
    """Valida o formato HMAC do webhook do Mercado Pago.

    Formato esperado: `ts=...,v1=...`. Se o segredo não estiver configurado,
    o chamador decide se aceita apenas em ambiente local/teste.
    """

    if not signature_header or not request_id or not data_id:
        return False
    parts = {}
    for item in signature_header.split(","):
        key, _, value = item.strip().partition("=")
        if key and value:
            parts[key] = value
    timestamp = parts.get("ts")
    received = parts.get("v1")
    if not timestamp or not received:
        return False
    manifest = f"id:{data_id};request-id:{request_id};ts:{timestamp};"
    expected = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, received)


def psp_provider_name() -> str:
    return get_settings().psp_provider


def build_psp_adapter(settings: Settings | None = None) -> PspAdapter:
    resolved = settings or get_settings()
    if resolved.psp_provider == "simulator":
        return SimulatorPspAdapter()
    token = (
        resolved.mercado_pago_access_token.get_secret_value()
        if resolved.mercado_pago_access_token is not None
        else ""
    )
    return MercadoPagoAdapter(
        token,
        base_url=resolved.mercado_pago_base_url,
        notification_url=resolved.mercado_pago_notification_url,
        timeout_seconds=resolved.psp_timeout_seconds,
    )


__all__ = [
    "CheckoutPreferenceRequest",
    "CheckoutPreferenceResult",
    "MercadoPagoAdapter",
    "PixChargeRequest",
    "PixChargeResult",
    "ProviderChargeback",
    "ProviderStatus",
    "PspAdapter",
    "PspError",
    "PspFee",
    "PspInvalidResponse",
    "PspUnavailable",
    "RefundResult",
    "SimulatorPspAdapter",
    "build_psp_adapter",
    "verify_webhook_signature",
]
