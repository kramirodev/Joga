"""Emissão de eventos financeiros append-only.

Regras:
- a escrita participa da transação do chamador; rollback não deixa evento;
- ``dedupe_key`` é determinística e a repetição devolve a linha existente;
- ``metadata`` é redigida e chaves de PII são removidas antes de persistir;
- o log estruturado ``finance.event`` nunca contém PII.
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.finance.models import EVENT_SOURCES, EVENT_TYPES, FinanceEvent
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.observability.redaction import (
    MAX_METADATA_BYTES,
    REDACTED,
    redact_text,
)

logger = logging.getLogger("joga.finance.events")

FORBIDDEN_METADATA_KEYS = frozenset({"email", "cpf", "phone", "name", "payer_email", "ip"})
SECRET_METADATA_KEYS = frozenset(
    {
        "password",
        "senha",
        "token",
        "access_token",
        "refresh_token",
        "authorization",
        "cookie",
        "set-cookie",
        "otp",
        "card",
        "cvv",
        "secret",
        "api_key",
        "apikey",
    }
)
MAX_DEDUPE_KEY = 120


def _is_forbidden_key(key: str) -> bool:
    """Casa ``email``/``cpf``/... como segmento, não como substring de código."""

    lowered = key.strip().lower().replace("-", "_")
    return bool(set(lowered.split("_")) & FORBIDDEN_METADATA_KEYS)


class FinanceEventInvalid(ValueError):
    """Evento fora do vocabulário ou com campo inválido."""


def _strip_forbidden(value: Any, *, depth: int = 0) -> Any:
    """Remove PII/segredos recursivamente e mascara PII em texto livre."""

    if depth > 8:
        return "[truncated]"
    if isinstance(value, Mapping):
        result: dict[str, Any] = {}
        for index, (key, item) in enumerate(value.items()):
            if index >= 100:
                result["_truncated"] = True
                break
            key_text = str(key)
            lowered = key_text.strip().lower()
            if _is_forbidden_key(key_text):
                continue
            if lowered in SECRET_METADATA_KEYS:
                result[key_text] = REDACTED
                continue
            result[key_text] = _strip_forbidden(item, depth=depth + 1)
        return result
    if isinstance(value, (list, tuple, set)):
        items = list(value)
        result_list = [_strip_forbidden(item, depth=depth + 1) for item in items[:100]]
        if len(items) > 100:
            result_list.append("[truncated]")
        return result_list
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, (bool, int, float)) or value is None:
        return value
    return redact_text(str(value))


def sanitize_finance_metadata(metadata: Mapping[str, Any] | None) -> dict[str, Any]:
    """Redige segredos/PII e remove as chaves proibidas da especificação §5."""

    if not metadata:
        return {}
    stripped = _strip_forbidden(dict(metadata))
    if not isinstance(stripped, dict):
        stripped = {"value": stripped}
    encoded = json.dumps(stripped, ensure_ascii=False, separators=(",", ":"), default=str)
    if len(encoded.encode("utf-8")) <= MAX_METADATA_BYTES:
        return stripped
    return {
        "_truncated": True,
        "preview": encoded[: MAX_METADATA_BYTES - 64],
    }


def _validate(
    *,
    event_type: str,
    source: str,
    amount_cents: int | None,
    ref_type: str | None,
    dedupe_key: str | None,
) -> None:
    if event_type not in EVENT_TYPES:
        raise FinanceEventInvalid(f"event_type_invalid:{event_type}")
    if source not in EVENT_SOURCES:
        raise FinanceEventInvalid(f"source_invalid:{source}")
    if amount_cents is not None and amount_cents < 0:
        raise FinanceEventInvalid("amount_negative")
    if ref_type is not None and len(ref_type) > 24:
        raise FinanceEventInvalid("ref_type_too_long")
    if dedupe_key is not None:
        if not dedupe_key.strip():
            raise FinanceEventInvalid("dedupe_key_empty")
        if len(dedupe_key) > MAX_DEDUPE_KEY:
            raise FinanceEventInvalid("dedupe_key_too_long")


def record_event(
    session: Session,
    event_type: str,
    *,
    user_id: uuid.UUID | None = None,
    ref_type: str | None = None,
    ref_id: uuid.UUID | None = None,
    amount_cents: int | None = None,
    metadata: Mapping[str, Any] | None = None,
    occurred_at: datetime | None = None,
    source: str = "api",
    dedupe_key: str | None = None,
) -> FinanceEvent:
    """Registra um evento na transação corrente, sem duplicar por ``dedupe_key``."""

    _validate(
        event_type=event_type,
        source=source,
        amount_cents=amount_cents,
        ref_type=ref_type,
        dedupe_key=dedupe_key,
    )
    key = dedupe_key.strip() if dedupe_key is not None else None
    if key is not None:
        existing = session.scalar(
            select(FinanceEvent).where(
                FinanceEvent.event_type == event_type,
                FinanceEvent.dedupe_key == key,
            )
        )
        if existing is not None:
            return existing

    event = FinanceEvent(
        event_type=event_type,
        occurred_at=ensure_utc(occurred_at or utcnow()),
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
        amount_cents=amount_cents,
        event_metadata=sanitize_finance_metadata(metadata),
        source=source,
        dedupe_key=key,
    )
    try:
        with session.begin_nested():
            session.add(event)
            session.flush()
    except IntegrityError:
        if key is None:
            raise
        existing = session.scalar(
            select(FinanceEvent).where(
                FinanceEvent.event_type == event_type,
                FinanceEvent.dedupe_key == key,
            )
        )
        if existing is None:
            raise
        return existing

    logger.info(
        "finance.event",
        extra={
            "finance_event": {
                "id": str(event.id),
                "event_type": event.event_type,
                "occurred_at": event.occurred_at.isoformat(),
                "user_id": str(event.user_id) if event.user_id is not None else None,
                "ref_type": event.ref_type,
                "ref_id": str(event.ref_id) if event.ref_id is not None else None,
                "amount_cents": event.amount_cents,
                "currency": event.currency,
                "source": event.source,
                "dedupe_key": event.dedupe_key,
                "metadata": event.event_metadata,
            }
        },
    )
    return event


__all__ = [
    "FORBIDDEN_METADATA_KEYS",
    "FinanceEventInvalid",
    "record_event",
    "sanitize_finance_metadata",
]
