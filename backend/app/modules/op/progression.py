"""Escada, colocação e fórmula de ganho/perda de OP (ADR 0092 §2.2–§2.5).

Funções puras, sem banco: a escada de elos/subdivisões, o degrau derivado do
MMR usado na convergência e a fórmula do delta de uma partida ranqueada.

Decisões de contrato desta fase:

- A colocação termina com elo/subdivisão derivados do **MMR após a 5ª
  partida**, OP 0 e teto **Coroado III** (ADR 0092 §2.3). A colocação nunca
  atribui Lenda; a faixa acima do teto é truncada em Coroado III.
- O degrau derivado do MMR divide cada faixa de 200 MMR em quatro subdivisões
  de 50, na ordem IV → I. A faixa Iniciado usa o piso nominal de 1000 MMR.
  Esse é o mapping adotado em 2026-12-11 (ADR 0092 §2.4): cortes de elo em
  1200, 1400, 1600 e 1800; 200 MMR por elo e 50 por subdivisão. A divisão usa
  o piso inteiro (``// 50``), então o limite inferior pertence à subdivisão
  mais alta da faixa (1200 → Competidor IV, 1250 → Competidor III) e MMR
  abaixo de 1000 cai no piso Iniciado IV.
- A promoção/queda usa carry: o excedente atravessa quantos degraus forem
  necessários, o piso é Iniciado IV com 0 OP e Coroado I pode passar de 100 OP
  (pontuação da disputa de Lenda). Lenda nunca é alcançada por carry; a vaga é
  decidida pela ordenação de ``select_legend_members``.
- A Lenda exige OP mínimo de 100 para ocupar/segurar vaga. Essa é uma decisão
  de contrato derivada dos pontos **[PROPOSED]** da ADR §9.2 (itens 4, 5 e 10):
  vaga livre não promove quem não tem 100 OP e quem cai abaixo de 100 sai para
  Coroado I mantendo os pontos.
- O reset trimestral regride o MMR 25% em direção a 1500 (ADR §2.7 e §9.2 item
  6, **[PROPOSED]**). RD e volatilidade não são tocados.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from datetime import datetime

from app.modules.identity.clock import ensure_utc
from app.modules.ratings.engine import PLACEMENT_MATCHES

OP_PER_SUBDIVISION = 100
SUBDIVISIONS_PER_ELO = 4

# Vaga de Lenda por temporada/modalidade e OP mínimo para ocupá-la.
LENDA_SLOTS = 50
LENDA_MIN_OP = OP_PER_SUBDIVISION

# Reset trimestral: 25% da distância até o ponto neutro.
MMR_RESET_NEUTRAL = 1500.0
MMR_RESET_RETENTION = 0.75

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

# Teto da colocação: Coroado III (ordinal 13), nunca Lenda (ADR 0092 §2.3).
PLACEMENT_MAX_ELO = "COROADO"
PLACEMENT_MAX_SUBDIVISION = 3
PLACEMENT_MAX_ORDINAL = ELO_ORDER.index(PLACEMENT_MAX_ELO) * SUBDIVISIONS_PER_ELO + (
    SUBDIVISIONS_PER_ELO - PLACEMENT_MAX_SUBDIVISION
)

# Piso nominal da faixa Iniciado para dividir o MMR em subdivisões de 50.
INICIADO_FLOOR = 1000.0
MMR_BAND_WIDTH = 200.0


@dataclass(frozen=True)
class OpDelta:
    """Delta de OP aplicado e as parcelas usadas, para auditoria/teste."""

    delta: int
    gain: int
    convergence: int


@dataclass(frozen=True)
class LadderPosition:
    """Degrau resultante de um delta de OP, com o excedente carregado."""

    elo: str
    subdivision: int | None
    op: int


@dataclass(frozen=True)
class LegendCandidate:
    """Chave de ordenação de um candidato à vaga de Lenda.

    ``arrived_at`` é ``legend_joined_at`` para quem já está na Lenda e
    ``entered_coroado_i_at`` para quem disputa em Coroado I; ``None`` quando o
    apoio ainda não foi gravado (resolve por ``user_id``, estável).
    """

    user_id: uuid.UUID
    op: int
    mmr: float | None = None
    wins: int = 0
    arrived_at: datetime | None = None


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


def position_for_ordinal(ordinal: int) -> tuple[str, int | None]:
    """Converte o ordinal interno (0..16) em elo e subdivisão."""
    if ordinal == LENDA_ORDINAL:
        return LENDA_ELO, None
    if not 0 <= ordinal < LENDA_ORDINAL:
        raise ValueError(f"ordinal inválido: {ordinal!r}")
    return (
        ELO_ORDER[ordinal // SUBDIVISIONS_PER_ELO],
        4 - (ordinal % SUBDIVISIONS_PER_ELO),
    )


def placement_position(mmr: float) -> tuple[str, int]:
    """Elo e subdivisão ao concluir a colocação, a partir do MMR após a partida.

    Usa o mesmo mapping da convergência (``mmr_ordinal``): 200 MMR por elo, 50
    por subdivisão, cortes 1200/1400/1600/1800 e ordem IV → I. A divisão usa o
    piso inteiro (``// 50``), então o limite inferior de cada faixa pertence à
    subdivisão mais alta: 1200 → Competidor IV, 1250 → Competidor III, 1650 →
    Coroado III. MMR abaixo de 1000 cai no piso Iniciado IV e o resultado é
    truncado em Coroado III (ordinal 13); MMR ≥ 1800 nunca vira Lenda na
    colocação. O OP inicial continua 0 e é aplicado pelo serviço.
    """

    ordinal = min(mmr_ordinal(mmr), PLACEMENT_MAX_ORDINAL)
    elo, subdivision = position_for_ordinal(ordinal)
    if subdivision is None:  # pragma: no cover - ordinal máximo é 13
        raise ValueError(f"colocação não pode resultar em {elo!r}")
    return elo, subdivision


def apply_carry(
    *,
    elo: str,
    subdivision: int | None,
    op: int,
    delta: int,
) -> LadderPosition:
    """Aplica o delta com carry, sem escudo nem série (§2.5).

    Sobe um degrau a cada 100 OP e leva o excedente; desce um degrau a cada
    déficit de 100 OP e leva o excedente. O piso é Iniciado IV com 0 OP.
    Coroado I não promove para Lenda: o OP pode passar de 100 como pontuação
    da disputa de vaga. Em Lenda o delta altera apenas o OP (a vaga é
    recalculada por ``select_legend_members``).
    """

    if op < 0:
        raise ValueError(f"OP inválido: {op!r}")
    if elo == LENDA_ELO:
        return LadderPosition(elo=LENDA_ELO, subdivision=None, op=max(0, op + delta))

    ordinal = ordinal_for_elo(elo, subdivision)
    remaining = op + delta

    # Coroado I é o último degrau por carry; não existe promoção automática.
    while remaining >= OP_PER_SUBDIVISION and ordinal < LENDA_ORDINAL - 1:
        ordinal += 1
        remaining -= OP_PER_SUBDIVISION

    while remaining < 0 and ordinal > 0:
        ordinal -= 1
        remaining += OP_PER_SUBDIVISION

    if remaining < 0:
        remaining = 0

    new_elo, new_subdivision = position_for_ordinal(ordinal)
    return LadderPosition(elo=new_elo, subdivision=new_subdivision, op=int(remaining))


def mmr_after_reset(rating: float) -> float:
    """MMR após o reset trimestral: 25% da distância até 1500 (§2.7)."""

    return MMR_RESET_NEUTRAL + MMR_RESET_RETENTION * (float(rating) - MMR_RESET_NEUTRAL)


def legend_order_key(
    candidate: LegendCandidate,
) -> tuple[int, float, int, float, str]:
    """Ordem da disputa de Lenda (§2.6).

    OP desc, MMR desc, vitórias desc, quem chegou antes e, por fim, ``user_id``
    para desempate determinístico. O MMR ausente vale menos que qualquer MMR.
    """

    mmr = candidate.mmr if candidate.mmr is not None else float("-inf")
    arrived_rank = (
        ensure_utc(candidate.arrived_at).timestamp()
        if candidate.arrived_at is not None
        else float("inf")
    )
    return (-candidate.op, -mmr, -candidate.wins, arrived_rank, str(candidate.user_id))


def select_legend_members(
    candidates: list[LegendCandidate],
    *,
    slots: int = LENDA_SLOTS,
) -> set[uuid.UUID]:
    """Os ``slots`` primeiros por ``legend_order_key`` ocupam as vagas."""

    if slots <= 0:
        raise ValueError(f"vagas inválidas: {slots!r}")
    ordered = sorted(candidates, key=legend_order_key)
    return {candidate.user_id for candidate in ordered[:slots]}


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
    "LENDA_MIN_OP",
    "LENDA_ORDINAL",
    "LENDA_SLOTS",
    "MMR_RESET_NEUTRAL",
    "MMR_RESET_RETENTION",
    "OP_PER_SUBDIVISION",
    "PLACEMENT_MATCHES",
    "PLACEMENT_MAX_ELO",
    "PLACEMENT_MAX_ORDINAL",
    "PLACEMENT_MAX_SUBDIVISION",
    "SUBDIVISIONS_PER_ELO",
    "LadderPosition",
    "LegendCandidate",
    "OpDelta",
    "apply_carry",
    "clamp",
    "convergence_for",
    "delta_for",
    "gain_for",
    "legend_order_key",
    "mmr_after_reset",
    "mmr_ordinal",
    "ordinal_for_elo",
    "placement_position",
    "position_for_ordinal",
    "select_legend_members",
]
