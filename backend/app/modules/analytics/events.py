"""Escrita transacional dos eventos de analytics (bloco B da fila).

Regras (mapa canônico de 08/12):

- o evento é inserido na **mesma transação** do fato de domínio;
- ``event_id`` descreve a transição (``<entrada|lobby|match>:<transição>``) e é
  a chave de idempotência, inclusive no retry;
- ``occurred_at`` vem do relógio do servidor (o mesmo instante da transição);
- as propriedades não carregam PII: qualquer chave proibida falha alto em vez
  de vazar para o provedor.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from sqlalchemy import insert
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.modules.analytics.models import AnalyticsEvent
from app.modules.identity.clock import ensure_utc

QUEUE_JOINED = "queue_joined"
QUEUE_UPDATED = "queue_updated"
QUEUE_CANCELLED = "queue_cancelled"
QUEUE_EXPIRED = "queue_expired"
QUEUE_MATCHED = "queue_matched"
QUEUE_MATCH_INVALIDATED = "queue_match_invalidated"
LOBBY_CREATED = "lobby_created"
LOBBY_CANCELLED = "lobby_cancelled"
MATCH_CREATED = "match_created"
REFERRAL_CODE_ROTATED = "referral_code_rotated"
REFERRAL_REDEEMED = "referral_redeemed"
REFERRAL_QUALIFIED = "referral_qualified"
REFERRAL_CREDIT_GRANTED = "referral_credit_granted"
REFERRAL_INVITE_EXPIRED = "referral_invite_expired"

EVENT_NAMES = frozenset(
    {
        QUEUE_JOINED,
        QUEUE_UPDATED,
        QUEUE_CANCELLED,
        QUEUE_EXPIRED,
        QUEUE_MATCHED,
        QUEUE_MATCH_INVALIDATED,
        LOBBY_CREATED,
        LOBBY_CANCELLED,
        MATCH_CREATED,
        REFERRAL_CODE_ROTATED,
        REFERRAL_REDEEMED,
        REFERRAL_QUALIFIED,
        REFERRAL_CREDIT_GRANTED,
        REFERRAL_INVITE_EXPIRED,
    }
)

CLOSE_REASONS = frozenset({"user_leave", "replaced", "expired"})

# Chaves que nunca podem ir para o provedor de analytics. A lista é aplicada
# recursivamente (dict/list) no momento da escrita, não só nos testes.
FORBIDDEN_PROPERTY_KEYS = frozenset(
    {
        "email",
        "phone",
        "phone_number",
        "cpf",
        "cpf_hash",
        "chat",
        "chat_id",
        "message",
        "token",
        "access_token",
        "refresh_token",
        "password",
        "address",
        "street",
        "postal_code",
        "cep",
        "lat",
        "lng",
        "latitude",
        "longitude",
        "coordinates",
        "full_name",
        "display_name",
    }
)


class AnalyticsPropertyError(ValueError):
    """Propriedade proibida (PII/localização precisa) em evento de analytics."""


def assert_no_pii(value: Any, *, path: str = "properties") -> None:
    """Falha se ``value`` contiver chave proibida em qualquer nível."""

    if isinstance(value, Mapping):
        for key, item in value.items():
            key_text = str(key)
            if key_text.lower() in FORBIDDEN_PROPERTY_KEYS:
                raise AnalyticsPropertyError(
                    f"propriedade proibida em analytics: {path}.{key_text}"
                )
            assert_no_pii(item, path=f"{path}.{key_text}")
    elif isinstance(value, (list, tuple)):
        for index, item in enumerate(value):
            assert_no_pii(item, path=f"{path}[{index}]")


def waited_seconds(created_at: datetime, at: datetime) -> int:
    """Segundos inteiros entre a entrada na fila e a transição."""

    return max(0, int((ensure_utc(at) - ensure_utc(created_at)).total_seconds()))


class AnalyticsRecorder:
    """Insere eventos na Outbox dentro da transação corrente.

    Não abre transação, não faz commit e não fala com o provedor. Um
    ``event_id`` repetido é ignorado (``ON CONFLICT DO NOTHING``), o que torna
    retries do próprio fato idempotentes sem derrubar a requisição.
    """

    def __init__(self, session: Session) -> None:
        self._session = session

    def record(
        self,
        *,
        event_name: str,
        event_id: str,
        occurred_at: datetime,
        properties: Mapping[str, Any],
        user_id: uuid.UUID | None = None,
    ) -> None:
        if event_name not in EVENT_NAMES:
            raise ValueError(f"evento de analytics desconhecido: {event_name}")
        if not event_id:
            raise ValueError("evento de analytics exige event_id")
        payload = dict(properties)
        assert_no_pii(payload)
        values: dict[str, Any] = {
            "event_id": event_id,
            "event_name": event_name,
            "user_id": user_id,
            "occurred_at": ensure_utc(occurred_at),
            "properties": payload,
            "attempts": 0,
        }
        dialect = self._session.get_bind().dialect.name
        if dialect == "postgresql":
            self._session.execute(
                postgresql_insert(AnalyticsEvent)
                .values(**values)
                .on_conflict_do_nothing(index_elements=["event_id"])
            )
        elif dialect == "sqlite":
            self._session.execute(
                sqlite_insert(AnalyticsEvent)
                .values(**values)
                .on_conflict_do_nothing(index_elements=["event_id"])
            )
        else:  # pragma: no cover - apenas dialetos suportados rodam no produto
            self._session.execute(insert(AnalyticsEvent).values(**values))

    def updated_event_id(self, entry_id: uuid.UUID, changed: Mapping[str, Any]) -> str:
        """``event_id`` determinístico de ``queue_updated`` (``:<hash>``)."""

        signature = "|".join(f"{key}={changed[key]}" for key in sorted(changed))
        digest = hashlib.sha1(signature.encode("utf-8")).hexdigest()[:12]
        return f"{entry_id}:updated:{digest}"
