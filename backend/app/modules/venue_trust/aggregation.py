"""Agregação derivada do índice de confiabilidade (ADR 0090 §2.4 e §5.3).

A fonte continua sendo o evento da quadra. Este módulo só transforma amostras
já calculadas por quadra em um valor de **estabelecimento** (``organization_venue``):
média ponderada pelo número de eventos qualificáveis, com *shrinkage* para a
média da rede e amostra mínima de três quadras com eventos.

Regras derivadas ([C] na ADR):

- ``SHRINKAGE_K`` é a força do encolhimento; o valor é calibração e pode mudar
  com nova versão da régua (§9 questão 2).
- O peso de cada quadra é a contagem simples de eventos qualificáveis, a opção
  determinística registrada em §2.4 item 6.
- ``has_own_score`` só é verdadeiro com pelo menos ``MIN_QUALIFYING_SPACES``
  quadras com eventos. Abaixo disso o valor continua existindo apenas como
  média encolhida; a descoberta não o usa como score próprio.

A organização (o grau seguinte da pirâmide) fica fora desta entrega: nada na
descoberta ou no matchmaking precisa dela, e o desenho detalhado segue aberto
na §9 da ADR.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from app.modules.venue_trust.scoring import (
    ALGORITHM_VERSION,
    BASE_SCORE,
    MAX_SCORE,
    MIN_QUALIFYING_EVENTS,
    MIN_SCORE,
)

#: Amostra mínima para o estabelecimento ter score próprio (§2.4 item 5).
MIN_QUALIFYING_SPACES = MIN_QUALIFYING_EVENTS

#: Força do *shrinkage* para a média da rede. Parâmetro de calibração ([C]):
#: equivale a um evento virtual da rede antes da amostra observada.
SHRINKAGE_K = 1.0

#: Corte de descoberta da ADR §2.6. Não é rótulo público.
DISCOVERY_CUTOFF_SCORE = 30.0


def _clamp(value: float) -> float:
    return min(MAX_SCORE, max(MIN_SCORE, value))


@dataclass(frozen=True)
class SpaceTrustSample:
    """Leitura por quadra usada como entrada da agregação."""

    space_id: uuid.UUID
    score: float
    qualifying_events: int


@dataclass(frozen=True)
class VenueTrustScore:
    """Valor derivado do estabelecimento; nunca é fonte nem rótulo público."""

    score: float
    qualifying_spaces: int
    qualifying_events: int
    has_own_score: bool
    algorithm_version: str = ALGORITHM_VERSION


def aggregate_venue_trust(
    samples: Sequence[SpaceTrustSample],
    *,
    network_score: float = BASE_SCORE,
) -> VenueTrustScore:
    """Média ponderada por eventos, encolhida para a rede.

    Quadras sem evento qualificável não entram na amostra. Sem nenhuma amostra
    o valor é a média da rede e ``has_own_score`` é falso. O resultado sempre
    respeita a escala [20, 100] e é arredondado a duas casas.
    """

    qualifying = tuple(sample for sample in samples if sample.qualifying_events > 0)
    total_events = sum(sample.qualifying_events for sample in qualifying)
    network = _clamp(float(network_score))
    if not qualifying or total_events <= 0:
        return VenueTrustScore(
            score=round(network, 2),
            qualifying_spaces=0,
            qualifying_events=0,
            has_own_score=False,
        )

    weighted = sum(sample.score * sample.qualifying_events for sample in qualifying) / float(
        total_events
    )
    shrinkage = SHRINKAGE_K / (float(total_events) + SHRINKAGE_K)
    shrunk = (1.0 - shrinkage) * weighted + shrinkage * network
    return VenueTrustScore(
        score=round(_clamp(shrunk), 2),
        qualifying_spaces=len(qualifying),
        qualifying_events=total_events,
        has_own_score=len(qualifying) >= MIN_QUALIFYING_SPACES,
    )


def is_discoverable(score: VenueTrustScore | None) -> bool:
    """O corte só esconde quem tem score próprio abaixo de 30.

    Estabelecimento sem amostra mínima não é escondido: a ausência de score
    próprio não é motivo para retirar a quadra da descoberta padrão.
    """

    if score is None or not score.has_own_score:
        return True
    return score.score >= DISCOVERY_CUTOFF_SCORE


__all__ = [
    "DISCOVERY_CUTOFF_SCORE",
    "MIN_QUALIFYING_SPACES",
    "SHRINKAGE_K",
    "SpaceTrustSample",
    "VenueTrustScore",
    "aggregate_venue_trust",
    "is_discoverable",
]
