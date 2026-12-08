"""Envio de lotes de eventos de analytics para o PostHog.

O endpoint é o ``/batch/`` do PostHog (capture em lote). A chave é write-only
(project API key) e nunca é registrada em log. Sem chave configurada, nenhum
lote é enviado e nenhuma linha é marcada como processada.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Protocol

import httpx

from app.core.config import Settings


class AnalyticsBatchSender(Protocol):
    """Transporte de um lote de eventos já prontos para o provedor."""

    def send(self, batch: Sequence[Mapping[str, Any]]) -> None: ...

    def close(self) -> None: ...


class PostHogBatchSender:
    """Cliente HTTP mínimo do PostHog ``/batch/``."""

    def __init__(
        self,
        *,
        api_key: str,
        host: str,
        timeout_seconds: int = 5,
        client: httpx.Client | None = None,
    ) -> None:
        self._api_key = api_key
        self._url = f"{host.rstrip('/')}/batch/"
        self._client = client or httpx.Client(timeout=timeout_seconds)

    def send(self, batch: Sequence[Mapping[str, Any]]) -> None:
        response = self._client.post(
            self._url,
            json={"api_key": self._api_key, "batch": list(batch)},
        )
        response.raise_for_status()

    def close(self) -> None:
        self._client.close()


def build_posthog_sender(settings: Settings) -> PostHogBatchSender | None:
    """Constrói o sender apenas quando a chave do projeto está configurada."""

    api_key = settings.posthog_project_api_key.get_secret_value().strip()
    if not api_key:
        return None
    return PostHogBatchSender(
        api_key=api_key,
        host=settings.posthog_host,
        timeout_seconds=settings.analytics_outbox_timeout_seconds,
    )
