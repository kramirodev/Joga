"""Escada, colocação e fórmula de ganho/perda de OP (ADR 0092 §2.2–§2.5).

Funções puras, sem banco: a escada de elos/subdivisões, o degrau derivado do
MMR usado na convergência e a fórmula do delta de uma partida ranqueada.

Decisões de contrato desta fase:

- A colocação termina em **Iniciado IV com 0 OP** (instrução da Q-67 fase B).
  A ADR 0092 §2.3 prevê elo/subdivisão pelo MMR com teto Coroado III, mas os
  cortes de MMR por subdivisão seguem **[PROPOSED]** (§9.2 item 1). Esta fase
  usa a subdivisão inicial fixa e deixa a atribuição por MMR para decisão
  posterior.
- O degrau derivado do MMR divide cada faixa de 200 MMR em quatro subdivisões
  de 50, na ordem IV → I. A faixa Iniciado usa o piso nominal de 1000 MMR.
  Esse mapeamento é o contrato provisório usado só pela convergência.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from app.modules.ratings.engine import PLACEMENT_MATCHES

OP_PER_SUBDIVISION = 100
SUBDIVISIONS_PER_ELO = 4

BASE_GAIN = 40
GAIN_MIN = 30
GAIN_MAX = 50
GAIN_RANGE_HALF = 20
CONVERGENCE_PER_SUBDIVISION = 2
CONVERGENCE_CAP = 6
DELTA_LIMIT = 55

ELO_ORDER: tuple[str, ...] = ("INICIADO", "COMPETIDOR", "CAMPEAO", "COROADO")
LENDA_ELO = "LENDA"
LENDA_ORDINAL = 16

INICIAL_ELO = "INICIADO"
INICIAL_SUBDIVISION = 4

# Piso nominal da faixa Iniciado para dividir o MMR em subdivisões de 50.
INICIADO_FLOOR = 1000.0
MMR_BAND_WIDTH = 200.0


@dataclass(frozen=True)
class OpDelta:
    """Delta de OP aplicado e as parcelas usadas, para auditoria/teste."""

    delta: int
    gain: int
    convergence: int


def clamp(value: float | int, low: float | int, high: float | int) -> float | int:
    return max(low, min(high, value))


def ordinal_for_elo(elo: str, subdivision: int | None) -> int:
    """Ordinal interno do degrau (0 = Iniciado IV … 15 = Coroado I, 16 = Lenda)."""
    if elo == LENDA_ELO:
        return LENDA_ORDINAL
    if elo not in ELO_ORDER:
        raise ValueError(f"elo inválido: {elo!r}")
    if subdivision not in (1, 2, 3, 4):
        raise ValueError(f"subdivisão inválida: {subdivision!r}")
    return ELO_ORDER.index(elo) * SUBDIVISIONS_PER_ELO + (4 - subdivision)


def mmr_ordinal(mmr: float) -> int:
    """Degrau derivado do MMR, usado só no ajuste de convergência.

    Cada faixa de elo tem 200 MMR e quatro subdivisões de 50, IV → I. A faixa
    Iniciado é aberta abaixo de 1200 e usa 1000 como piso nominal.
    """
    rating = float(mmr)
    if rating >= 1800:
        return LENDA_ORDINAL
    if rating >= 1600:
        elo_index = 3
    elif rating >= 1400:
        elo_index = 2
    elif rating >= 1200:
        elo_index = 1
    else:
        elo_index = 0
    floor = INICIADO_FLOOR + MMR_BAND_WIDTH * elo_index
    step = int((rating - floor) // 50.0)
    step = min(max(step, 0), SUBDIVISIONS_PER_ELO - 1)
    return elo_index * SUBDIVISIONS_PER_ELO + step


def convergence_for(
    mmr: float,
    elo: str | None,
    subdivision: int | None,
) -> int:
    """Ajuste de convergência: ±2 por subdivisão de gap, limitado a ±6.

    Em colocação (sem elo) e em Lenda (sem subdivisão) não há convergência.
    """
    if elo is None or subdivision is None or elo == LENDA_ELO:
        return 0
    gap = mmr_ordinal(mmr) - ordinal_for_elo(elo, subdivision)
    return int(clamp(CONVERGENCE_PER_SUBDIVISION * gap, -CONVERGENCE_CAP, CONVERGENCE_CAP))


def gain_for(expected: float) -> int:
    """Ganho base 40, linear entre 30 e 50 pela probabilidade de vitória."""
    probability = float(clamp(float(expected), 0.0, 1.0))
    raw = BASE_GAIN + GAIN_RANGE_HALF * (0.5 - probability)
    rounded = math.floor(raw + 0.5)
    return int(clamp(rounded, GAIN_MIN, GAIN_MAX))


def delta_for(
    *,
    expected: float,
    result: str,
    mmr: float,
    elo: str | None,
    subdivision: int | None,
) -> OpDelta:
    """Delta de OP de uma partida (§2.4).

    ``result`` é o resultado canônico por jogador (``WIN``/``LOSS``/``DRAW``).
    A convergência soma no ganho e abate na perda; o total é limitado a ±55 e o
    empate vale 0.
    """
    if result == "DRAW":
        return OpDelta(delta=0, gain=0, convergence=0)
    if result not in ("WIN", "LOSS"):
        raise ValueError(f"resultado inválido: {result!r}")

    gain = gain_for(expected)
    convergence = convergence_for(mmr, elo, subdivision)
    signed = gain if result == "WIN" else -gain
    return OpDelta(
        delta=int(clamp(signed + convergence, -DELTA_LIMIT, DELTA_LIMIT)),
        gain=gain,
        convergence=convergence,
    )


__all__ = [
    "BASE_GAIN",
    "CONVERGENCE_CAP",
    "CONVERGENCE_PER_SUBDIVISION",
    "DELTA_LIMIT",
    "ELO_ORDER",
    "GAIN_MAX",
    "GAIN_MIN",
    "INICIAL_ELO",
    "INICIAL_SUBDIVISION",
    "LENDA_ELO",
    "LENDA_ORDINAL",
    "OP_PER_SUBDIVISION",
    "PLACEMENT_MATCHES",
    "SUBDIVISIONS_PER_ELO",
    "OpDelta",
    "clamp",
    "convergence_for",
    "delta_for",
    "gain_for",
    "mmr_ordinal",
    "ordinal_for_elo",
]
