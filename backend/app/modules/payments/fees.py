"""Tarifa do PSP por cobrança aprovada (especificação de dados financeiros §2.1).

O valor real vem do PSP (``fee_details``/``net_received_amount``) e só é
estimado pela tabela configurada quando o PSP não devolve a informação. A
persistência é idempotente por ``payment_id`` e nunca troca uma tarifa maior
por uma menor sem um motivo explícito (ajuste ``manual``).
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.modules.payments.adapter import ProviderStatus
from app.modules.payments.models import PaymentFee, PurchasePayment

FEE_METHODS = ("pix", "credit_card", "boleto")
FEE_SOURCES = ("psp_webhook", "calculated", "manual")
MAX_INSTALLMENTS = 6

_METHOD_ALIASES = {
    "pix": "pix",
    "bank_transfer": "pix",
    "credit_card": "credit_card",
    "debit_card": "credit_card",
    "visa": "credit_card",
    "master": "credit_card",
    "mastercard": "credit_card",
    "amex": "credit_card",
    "elo": "credit_card",
    "hipercard": "credit_card",
    "ticket": "boleto",
    "boleto": "boleto",
    "bolbradesco": "boleto",
    "pec": "boleto",
}


@dataclass(frozen=True)
class FeeSnapshot:
    """Tarifa resolvida pronta para persistir e publicar no evento."""

    method: str
    installments: int
    psp_fee_cents: int
    psp_fee_rate_bps: int
    net_amount_cents: int
    settlement_date: date | None
    fee_source: str
    raw: dict[str, Any] | None


def normalize_method(value: str | None, fallback: str = "pix") -> str:
    """Mapeia o método/meio do PSP para o vocabulário fechado da tabela."""

    if value is not None:
        mapped = _METHOD_ALIASES.get(value.strip().lower())
        if mapped is not None:
            return mapped
    return fallback if fallback in FEE_METHODS else "pix"


def normalize_installments(value: int | None) -> int:
    """Mantém a constraint ``1..6`` mesmo diante de payload estranho."""

    if value is None or value < 1:
        return 1
    return min(value, MAX_INSTALLMENTS)


def _tariff(method: str, settings: Settings) -> tuple[int, int]:
    if method == "credit_card":
        return settings.psp_fee_credit_card_bps, settings.psp_fee_credit_card_fixed_cents
    if method == "boleto":
        return settings.psp_fee_boleto_bps, settings.psp_fee_boleto_fixed_cents
    return settings.psp_fee_pix_bps, settings.psp_fee_pix_fixed_cents


def _rate_bps(fee_cents: int, gross_cents: int) -> int:
    if gross_cents <= 0:
        return 0
    return (fee_cents * 10_000 + gross_cents // 2) // gross_cents


def calculate_fee(
    amount_cents: int,
    method: str = "pix",
    installments: int = 1,
    *,
    settings: Settings | None = None,
) -> FeeSnapshot:
    """Tarifa determinística a partir da tabela configurada (fallback)."""

    resolved = settings or get_settings()
    normalized_method = normalize_method(method)
    normalized_installments = normalize_installments(installments)
    gross = max(0, amount_cents)
    bps, fixed_cents = _tariff(normalized_method, resolved)
    fee_cents = (gross * bps + 5_000) // 10_000 + fixed_cents
    fee_cents = min(fee_cents, gross)
    return FeeSnapshot(
        method=normalized_method,
        installments=normalized_installments,
        psp_fee_cents=fee_cents,
        psp_fee_rate_bps=_rate_bps(fee_cents, gross),
        net_amount_cents=gross - fee_cents,
        settlement_date=None,
        fee_source="calculated",
        raw=None,
    )


def resolve_fee(
    amount_cents: int,
    status: ProviderStatus,
    *,
    fallback_method: str,
    settings: Settings | None = None,
) -> FeeSnapshot:
    """Prefere a tarifa do PSP; sem dado válido, calcula pela tabela."""

    provided = status.fee
    method = normalize_method(
        provided.method if provided is not None else None,
        fallback_method,
    )
    installments = normalize_installments(provided.installments if provided is not None else None)
    settlement = provided.settlement_date if provided is not None else None
    gross = max(0, amount_cents)

    if provided is not None:
        fee_cents = provided.psp_fee_cents
        if fee_cents is None and provided.net_amount_cents is not None:
            candidate = gross - provided.net_amount_cents
            fee_cents = candidate if candidate >= 0 else None
        if fee_cents is not None and 0 <= fee_cents <= gross:
            return FeeSnapshot(
                method=method,
                installments=installments,
                psp_fee_cents=fee_cents,
                psp_fee_rate_bps=_rate_bps(fee_cents, gross),
                net_amount_cents=gross - fee_cents,
                settlement_date=settlement,
                fee_source="psp_webhook",
                raw=provided.raw,
            )

    calculated = calculate_fee(
        gross,
        method,
        installments,
        settings=settings,
    )
    return replace(calculated, settlement_date=settlement)


def _should_replace(
    existing: PaymentFee,
    snapshot: FeeSnapshot,
    *,
    allow_lower: bool,
    reason: str | None,
) -> bool:
    explicit_override = allow_lower and bool(reason and reason.strip())
    if existing.fee_source == "manual" and snapshot.fee_source != "manual":
        return explicit_override
    if snapshot.fee_source == "calculated" and existing.fee_source == "psp_webhook":
        return False
    if snapshot.psp_fee_cents < existing.psp_fee_cents and not explicit_override:
        return False
    return (
        existing.method != snapshot.method
        or existing.installments != snapshot.installments
        or existing.psp_fee_cents != snapshot.psp_fee_cents
        or existing.psp_fee_rate_bps != snapshot.psp_fee_rate_bps
        or existing.net_amount_cents != snapshot.net_amount_cents
        or existing.settlement_date != snapshot.settlement_date
        or existing.fee_source != snapshot.fee_source
        or existing.raw != snapshot.raw
    )


def upsert_fee(
    session: Session,
    payment: PurchasePayment,
    snapshot: FeeSnapshot,
    *,
    allow_lower: bool = False,
    reason: str | None = None,
) -> PaymentFee:
    """Cria ou atualiza a tarifa da cobrança sem duplicar e sem reduzir.

    ``allow_lower`` só vale com ``reason`` preenchido: é o caminho de ajuste
    manual, que não sobrescreve dado do PSP por acidente.
    """

    existing = session.scalar(select(PaymentFee).where(PaymentFee.payment_id == payment.id))
    if existing is None:
        row = PaymentFee(
            payment_id=payment.id,
            method=snapshot.method,
            installments=snapshot.installments,
            psp_fee_cents=snapshot.psp_fee_cents,
            psp_fee_rate_bps=snapshot.psp_fee_rate_bps,
            net_amount_cents=snapshot.net_amount_cents,
            settlement_date=snapshot.settlement_date,
            fee_source=snapshot.fee_source,
            raw=snapshot.raw,
        )
        session.add(row)
        session.flush()
        return row

    if not _should_replace(
        existing,
        snapshot,
        allow_lower=allow_lower,
        reason=reason,
    ):
        return existing

    existing.method = snapshot.method
    existing.installments = snapshot.installments
    existing.psp_fee_cents = snapshot.psp_fee_cents
    existing.psp_fee_rate_bps = snapshot.psp_fee_rate_bps
    existing.net_amount_cents = snapshot.net_amount_cents
    existing.settlement_date = snapshot.settlement_date
    existing.fee_source = snapshot.fee_source
    existing.raw = snapshot.raw
    session.flush()
    return existing


def ensure_payment_fee(
    session: Session,
    payment: PurchasePayment,
    status: ProviderStatus,
    *,
    fallback_method: str,
    settings: Settings | None = None,
) -> PaymentFee:
    """Resolve e persiste a tarifa na mesma transação do pagamento aprovado."""

    snapshot = resolve_fee(
        payment.amount_cents,
        status,
        fallback_method=fallback_method,
        settings=settings,
    )
    return upsert_fee(session, payment, snapshot)


def fee_metadata(fee: PaymentFee) -> dict[str, Any]:
    """Campos que ``payment.approved`` passa a carregar no metadata."""

    return {
        "method": fee.method,
        "installments": fee.installments,
        "psp_fee_cents": fee.psp_fee_cents,
        "net_amount_cents": fee.net_amount_cents,
        "settlement_date": (
            fee.settlement_date.isoformat() if fee.settlement_date is not None else None
        ),
        "fee_source": fee.fee_source,
    }


__all__ = [
    "FEE_METHODS",
    "FEE_SOURCES",
    "FeeSnapshot",
    "MAX_INSTALLMENTS",
    "calculate_fee",
    "ensure_payment_fee",
    "fee_metadata",
    "normalize_installments",
    "normalize_method",
    "resolve_fee",
    "upsert_fee",
]
