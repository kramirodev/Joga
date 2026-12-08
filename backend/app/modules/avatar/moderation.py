"""Moderação automática obrigatória da foto de avatar.

A foto só é publicada depois de passar pela Image API do Azure AI Content
Safety. Qualquer falha do provedor (configuração ausente, timeout, resposta
inválida, status diferente de 200) é **fail closed**: o upload não publica.
A imagem e o base64 nunca aparecem em log, mensagem de erro ou auditoria.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from app.core.config import Settings

CONTENT_SAFETY_API_VERSION = "2024-09-01"
SEXUAL_CATEGORY = "Sexual"
VIOLENCE_CATEGORY = "Violence"

REJECTED_CODE = "avatar_rejected"
UNAVAILABLE_CODE = "avatar_moderation_unavailable"


class AvatarModerationError(Exception):
    """Erro base da moderação de avatar."""

    code = UNAVAILABLE_CODE


class AvatarRejected(AvatarModerationError):
    """Conteúdo acima do limite configurado; não deve ser publicado."""

    code = REJECTED_CODE


class AvatarModerationUnavailable(AvatarModerationError):
    """Provedor indisponível ou mal configurado; falha fechada."""

    code = UNAVAILABLE_CODE


class ImageModerator(Protocol):
    """Contrato substituível da moderação de imagem."""

    def review(self, image: bytes) -> None: ...


@dataclass(frozen=True)
class ContentSafetySeverities:
    """Severidades normalizadas (0–6) das categorias verificadas."""

    sexual: int
    violence: int


def _parse_severities(categories: object) -> dict[str, int]:
    """Lê ``categoriesAnalysis`` sem inventar valores ausentes."""

    if not isinstance(categories, list):
        raise AvatarModerationUnavailable("resposta de moderação inválida")
    severities: dict[str, int] = {}
    for item in categories:
        if not isinstance(item, dict):
            continue
        category = item.get("category")
        severity = item.get("severity")
        if (
            isinstance(category, str)
            and isinstance(severity, int)
            and not isinstance(severity, bool)
        ):
            severities[category] = severity
    if SEXUAL_CATEGORY not in severities or VIOLENCE_CATEGORY not in severities:
        # Sem as duas categorias não há como afirmar que a imagem é segura.
        raise AvatarModerationUnavailable("resposta de moderação incompleta")
    return severities


def evaluate_categories(
    categories: object,
    *,
    sexual_threshold: int,
    violence_threshold: int,
) -> ContentSafetySeverities:
    """Aplica os limites; reprova ou falha fechada, nunca publica no escuro."""

    severities = _parse_severities(categories)
    result = ContentSafetySeverities(
        sexual=severities[SEXUAL_CATEGORY],
        violence=severities[VIOLENCE_CATEGORY],
    )
    if result.sexual >= sexual_threshold or result.violence >= violence_threshold:
        raise AvatarRejected("imagem reprovada pela moderação automática")
    return result


class AzureContentSafetyModerator:
    """Cliente mínimo da Image API do Azure AI Content Safety."""

    def __init__(
        self,
        *,
        endpoint: str,
        subscription_key: str,
        timeout_seconds: float = 8.0,
        sexual_threshold: int = 2,
        violence_threshold: int = 4,
        api_version: str = CONTENT_SAFETY_API_VERSION,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        stripped = endpoint.strip().rstrip("/")
        if not stripped.startswith("https://"):
            raise AvatarModerationUnavailable("endpoint de moderação inválido")
        if not subscription_key.strip():
            raise AvatarModerationUnavailable("chave de moderação ausente")
        self._endpoint = stripped
        self._subscription_key = subscription_key.strip()
        self._timeout_seconds = timeout_seconds
        self._sexual_threshold = sexual_threshold
        self._violence_threshold = violence_threshold
        self._api_version = api_version
        self._transport = transport

    @classmethod
    def from_settings(cls, settings: Settings) -> AzureContentSafetyModerator | None:
        """Cliente configurado, ou ``None`` quando falta endpoint/chave."""

        endpoint = (settings.azure_content_safety_endpoint or "").strip()
        key = settings.azure_content_safety_key
        if not endpoint or key is None or not key.get_secret_value().strip():
            return None
        return cls(
            endpoint=endpoint,
            subscription_key=key.get_secret_value(),
            timeout_seconds=settings.avatar_moderation_timeout_seconds,
            sexual_threshold=settings.avatar_nsfw_threshold,
            violence_threshold=settings.avatar_violence_threshold,
            api_version=settings.azure_content_safety_api_version,
        )

    def review(self, image: bytes) -> None:
        """Modera os bytes exatos que seriam publicados."""

        encoded = base64.b64encode(image).decode("ascii")
        url = f"{self._endpoint}/contentsafety/image:analyze?api-version={self._api_version}"
        body: dict[str, Any] = {"image": {"content": encoded}}
        try:
            with httpx.Client(
                timeout=self._timeout_seconds,
                trust_env=False,
                transport=self._transport,
            ) as client:
                response = client.post(
                    url,
                    json=body,
                    headers={
                        "Ocp-Apim-Subscription-Key": self._subscription_key,
                        "Content-Type": "application/json",
                    },
                )
        except httpx.HTTPError as exc:
            # A exceção do transporte não carrega o corpo/base64 enviado.
            raise AvatarModerationUnavailable("moderação indisponível") from exc
        if response.status_code != 200:
            raise AvatarModerationUnavailable("moderação indisponível")
        try:
            payload = response.json()
        except ValueError as exc:
            raise AvatarModerationUnavailable("resposta de moderação inválida") from exc
        categories = payload.get("categoriesAnalysis") if isinstance(payload, dict) else None
        evaluate_categories(
            categories,
            sexual_threshold=self._sexual_threshold,
            violence_threshold=self._violence_threshold,
        )


class UnconfiguredModerator:
    """Falha fechada quando a flag está ligada sem provedor utilizável."""

    def review(self, image: bytes) -> None:
        raise AvatarModerationUnavailable("moderação automática não configurada")


def moderator_from_settings(settings: Settings) -> ImageModerator:
    """Dependência da API: provedor configurado ou falha fechada no uso."""

    return AzureContentSafetyModerator.from_settings(settings) or UnconfiguredModerator()


__all__ = [
    "AvatarModerationError",
    "AvatarModerationUnavailable",
    "AvatarRejected",
    "AzureContentSafetyModerator",
    "ContentSafetySeverities",
    "ImageModerator",
    "REJECTED_CODE",
    "UNAVAILABLE_CODE",
    "UnconfiguredModerator",
    "evaluate_categories",
    "moderator_from_settings",
]
