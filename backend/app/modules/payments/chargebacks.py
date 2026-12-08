"""Chargebacks de cartão recebidos do PSP (especificação financeira §2.6).

O PSP notifica apenas o id do caso. O backend consulta o recurso, mapeia o
vocabulário do provedor para ``OPEN|WON|LOST|CLOSED`` e grava uma linha
idempotente por ``provider_case_id``. O valor é registrado para o critério de
receita líquida (receita − tarifas − reembolsos − chargebacks), mas nenhum
lançamento no ledger é feito automaticamente: compensação contábil exige
decisão registrada.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Protocol, cast

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.finance.events import record_event, sanitize_finance_metadata
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.payments.adapter import ProviderChargeback, PspAdapter
from app.modules.payments.models import Chargeback, PurchasePayment

TERMINAL_STATUSES = ("WON", "LOST", "CLOSED")
_EVENT_BY_STATUS = {
    "OPEN": "chargeback.opened",
    "WON": "chargeback.won",
    "LOST": "chargeback.lost",
}

# Vocabulário do Mercado Pago e sinônimos usuais de contestação. A chave é
# normalizada (minúscula, ``-``/espaço viram ``_``).
_STATUS_ALIASES = {
    "open": "OPEN",
    "opened": "OPEN",
    "in_process": "OPEN",
    "inprocess": "OPEN",
    "pending": "OPEN",
    "under_review": "OPEN",
    "claimed": "OPEN",
    "claim": "OPEN",
    "dispute": "OPEN",
    "disputed": "OPEN",
    "mediation": "OPEN",
    "in_mediation": "OPEN",
    "chargeback": "OPEN",
    "new": "OPEN",
    "won": "WON",
    "resolved_won": "WON",
    "closed_won": "WON",
    "lost": "LOST",
    "resolved_lost": "LOST",
    "closed_lost": "LOST",
    "closed": "CLOSED",
    "finished": "CLOSED",
    "resolved": "CLOSED",
    "cancelled": "CLOSED",
    "canceled": "CLOSED",
    "withdrawn": "CLOSED",
}


class ChargebackError(Exception):
    """Erro base de processamento de chargeback."""


class ChargebackStatusInvalid(ChargebackError):
    """Status do PSP fora do vocabulário conhecido."""


class ChargebackPaymentNotFound(ChargebackError):
    """Cobrança do chargeback não existe no banco interno."""


class ChargebackAdapterUnsupported(ChargebackError):
    """Adaptador de PSP sem consulta de chargeback."""


class ChargebackPspAdapter(Protocol):
    """Parte opcional do contrato do PSP usada só pelo fluxo de chargeback."""

    def get_chargeback(self, provider_case_id: str) -> ProviderChargeback: ...


def is_chargeback_event(event_type: str | None) -> bool:
    """Reconhece os tópicos de contestação/chargeback do PSP."""

    if not event_type:
        return False
    lowered = event_type.strip().lower()
    return any(token in lowered for token in ("chargeback", "dispute", "contest"))


def normalize_chargeback_status(value: str | None) -> str | None:
    """Mapeia o status do PSP para ``OPEN|WON|LOST|CLOSED``."""

    if not isinstance(value, str):
        return None
    key = value.strip().lower().replace("-", "_").replace(" ", "_")
    return _STATUS_ALIASES.get(key)


def resolve_chargeback_status(
    status: str | None,
    resolution_status: str | None = None,
) -> str | None:
    """Resolve o resultado final, preferindo ``resolution.status`` quando decide.

    O Mercado Pago devolve ``status='closed'`` e o desfecho em
    ``resolution.status`` (``won``/``lost``). Um ``closed`` sem resolução vira
    ``CLOSED``; ``in_process`` vira ``OPEN``.
    """

    resolution = normalize_chargeback_status(resolution_status)
    if resolution in {"WON", "LOST"}:
        return resolution
    base = normalize_chargeback_status(status)
    if base is not None:
        return base
    return resolution


def fetch_chargeback(adapter: PspAdapter, provider_case_id: str) -> ProviderChargeback:
    """Consulta o caso no adaptador, exigindo suporte explícito a chargeback."""

    getter = getattr(adapter, "get_chargeback", None)
    if not callable(getter):
        raise ChargebackAdapterUnsupported("psp_sem_suporte_chargeback")
    return cast(ChargebackPspAdapter, adapter).get_chargeback(provider_case_id)


def process_chargeback(
    session: Session,
    adapter: PspAdapter,
    provider_case_id: str,
    *,
    now: datetime | None = None,
) -> Chargeback:
    """Consulta e aplica o caso; usado pelo webhook e pelo worker de retry."""

    provider = fetch_chargeback(adapter, provider_case_id)
    return apply_chargeback(session, provider, now=now)


def apply_chargeback(
    session: Session,
    provider: ProviderChargeback,
    *,
    now: datetime | None = None,
) -> Chargeback:
    """Cria ou atualiza o caso sem duplicar e emite o evento da transição."""

    moment = now or utcnow()
    status = resolve_chargeback_status(provider.status, provider.resolution_status)
    if status is None:
        raise ChargebackStatusInvalid(f"chargeback_status_invalid:{provider.status}")

    case_id = provider.provider_case_id.strip()
    if not case_id:
        raise ChargebackError("provider_case_id_empty")
    if len(case_id) > 100:
        raise ChargebackError("provider_case_id_too_long")

    payment = _payment_for(session, provider.provider_payment_id)
    amount_cents = _amount_cents(provider.amount_cents, payment.amount_cents)
    opened_at = ensure_utc(provider.opened_at) if provider.opened_at is not None else moment
    reason = _safe_reason(provider.reason)
    raw = _safe_raw(provider.raw)

    existing = session.scalar(
        select(Chargeback).where(Chargeback.provider_case_id == case_id).with_for_update()
    )
    if existing is None:
        row = Chargeback(
            payment_id=payment.id,
            provider_case_id=case_id,
            status=status,
            amount_cents=amount_cents,
            reason=reason,
            opened_at=opened_at,
            closed_at=_closed_at(status, provider, moment),
            raw=raw,
        )
        session.add(row)
        session.flush()
        _emit_status_event(session, row, payment, status, moment)
        return row

    if not _status_transition_allowed(existing.status, status):
        # Replay fora de ordem não regride um desfecho já registrado.
        return existing

    existing.status = status
    existing.amount_cents = amount_cents
    existing.reason = reason
    existing.raw = raw
    if status in TERMINAL_STATUSES:
        existing.closed_at = existing.closed_at or _closed_at(status, provider, moment)
    else:
        existing.closed_at = None
    session.flush()
    _emit_status_event(session, existing, payment, status, moment)
    return existing


def _payment_for(session: Session, provider_payment_id: str | None) -> PurchasePayment:
    if not provider_payment_id:
        raise ChargebackPaymentNotFound("chargeback_payment_id_missing")
    payment = session.scalar(
        select(PurchasePayment).where(PurchasePayment.provider_payment_id == provider_payment_id)
    )
    if payment is None:
        raise ChargebackPaymentNotFound(f"chargeback_payment_not_found:{provider_payment_id}")
    return payment


def _amount_cents(provider_amount: int | None, fallback: int) -> int:
    if provider_amount is not None and provider_amount >= 0:
        return provider_amount
    return max(0, fallback)


def _closed_at(
    status: str,
    provider: ProviderChargeback,
    moment: datetime,
) -> datetime | None:
    if status not in TERMINAL_STATUSES:
        return None
    if provider.closed_at is not None:
        return ensure_utc(provider.closed_at)
    return moment


def _status_transition_allowed(current: str, incoming: str) -> bool:
    """Impede que um replay antigo reabra ou troque um desfecho consolidado."""

    if current == incoming:
        return True
    if current in {"WON", "LOST"}:
        return False
    if current == "CLOSED" and incoming == "OPEN":
        return False
    return True


def _safe_reason(value: str | None) -> str | None:
    if not value:
        return None
    sanitized = sanitize_finance_metadata({"reason": value}).get("reason")
    if sanitized is None:
        return None
    text = str(sanitized).strip()
    return text[:200] or None


def _safe_raw(raw: dict[str, Any]) -> dict[str, Any]:
    """Recorte explícito do recurso do PSP: ids, status, valor e datas."""

    summary: dict[str, Any] = {
        "id": raw.get("id"),
        "status": raw.get("status"),
        "amount": raw.get("amount"),
        "currency": raw.get("currency"),
        "date_created": raw.get("date_created"),
        "date_due": raw.get("date_due"),
        "date_documentation": raw.get("date_documentation"),
        "date_closed": raw.get("date_closed"),
    }
    payments = raw.get("payments")
    if isinstance(payments, list):
        payment_ids: list[Any] = []
        for item in payments[:5]:
            if isinstance(item, dict):
                payment_ids.append(
                    {
                        "id": item.get("id") or item.get("payment_id"),
                        "status": item.get("status"),
                    }
                )
            else:
                payment_ids.append(item)
        summary["payments"] = payment_ids
    resolution = raw.get("resolution")
    if isinstance(resolution, dict):
        summary["resolution"] = {
            "status": resolution.get("status"),
            "reason": resolution.get("reason"),
        }
    return sanitize_finance_metadata(summary)


def _emit_status_event(
    session: Session,
    row: Chargeback,
    payment: PurchasePayment,
    status: str,
    moment: datetime,
) -> None:
    event_type = _EVENT_BY_STATUS.get(status)
    if event_type is None:
        return
    occurred_at = row.opened_at if status == "OPEN" else (row.closed_at or moment)
    record_event(
        session,
        event_type,
        user_id=payment.user_id,
        ref_type="chargeback",
        ref_id=row.id,
        amount_cents=row.amount_cents,
        occurred_at=occurred_at,
        metadata={
            "payment_id": str(payment.id),
            "amount_cents": row.amount_cents,
            "status": status,
            "provider_case_id": row.provider_case_id,
        },
        source="webhook",
        dedupe_key=f"{event_type}:{row.provider_case_id}",
    )


__all__ = [
    "ChargebackAdapterUnsupported",
    "ChargebackError",
    "ChargebackPaymentNotFound",
    "ChargebackStatusInvalid",
    "TERMINAL_STATUSES",
    "apply_chargeback",
    "fetch_chargeback",
    "is_chargeback_event",
    "normalize_chargeback_status",
    "process_chargeback",
    "resolve_chargeback_status",
]
