"""Cálculo puro do índice de confiabilidade comercial da quadra (ADR 0090).

A unidade do índice é a **quadra** (``venue_space_id``). O score parte de 70,
é limitado a [20, 100] e soma os eventos da janela de 180 dias com peso de
meia-vida de 90 dias. Este módulo não conhece banco: recebe os eventos já
registrados e devolve o score, para que o cálculo seja determinístico e
testável sem sessão.

Decisões derivadas ([C] na ADR) e pendências ([PROPOSED] na §9):

- ``MONTHLY_GAIN_CAP`` é apenas a existência do teto de ganho mensal por
  conclusão sem incidente (§2.5 regra 4). O valor é calibração: o número de
  conclusões por mês é parâmetro de implementação e será revisto quando a
  questão 3 da §9 for decidida, com nova ``ALGORITHM_VERSION``.
- O multiplicador de reincidência (§2.5 regra 3) não é aplicado nesta versão:
  a fórmula é [PROPOSED] (§9 questão 1) e não pode ser tratada como decidida.
  Todo evento nasce com ``multiplier = 1.0``.
- "Conclusão sem incidente" usa a definição operacional mínima de reserva
  ``COMPLETED`` sem evento negativo no ciclo; a definição completa é
  [PROPOSED] (§9 questão 5).
"""

from __future__ import annotations

import math
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime

BASE_SCORE = 70.0
MIN_SCORE = 20.0
MAX_SCORE = 100.0
WINDOW_DAYS = 180.0
HALF_LIFE_DAYS = 90.0
ALGORITHM_VERSION = "venue_trust_v1"
MIN_QUALIFYING_EVENTS = 3
MONTHLY_GAIN_CAP = 10.0

VENUE_CANCEL_AFTER_CONFIRMATION = "venue_cancel_after_confirmation"
VENUE_DECLINE = "venue_decline"
AVAILABILITY_FAILURE = "availability_failure"
T2_SLA_BREACH = "t2_sla_breach"
BOOKING_COMPLETED_CLEAN = "booking_completed_clean"
CONTEST_UPHELD = "contest_upheld"

#: Catálogo fechado de eventos de §2.10 com o delta base de §2.5.
EVENT_DELTAS: dict[str, int] = {
    VENUE_CANCEL_AFTER_CONFIRMATION: -8,
    VENUE_DECLINE: -4,
    AVAILABILITY_FAILURE: -6,
    T2_SLA_BREACH: -2,
    BOOKING_COMPLETED_CLEAN: 1,
    CONTEST_UPHELD: 2,
}

NEGATIVE_EVENT_TYPES = frozenset(
    {
        VENUE_CANCEL_AFTER_CONFIRMATION,
        VENUE_DECLINE,
        AVAILABILITY_FAILURE,
        T2_SLA_BREACH,
    }
)

#: Sufixo determinístico da ``ref`` por tipo, usado nos hooks de reserva.
BOOKING_REF_SUFFIXES: dict[str, str] = {
    VENUE_CANCEL_AFTER_CONFIRMATION: "venue_cancel",
    VENUE_DECLINE: "venue_decline",
    AVAILABILITY_FAILURE: "availability_failure",
    T2_SLA_BREACH: "t2_sla",
    BOOKING_COMPLETED_CLEAN: "completed_clean",
}

#: Rótulo interno (só admin) do motivo do evento; nunca vai para o jogador.
EVENT_LABELS: dict[str, str] = {
    VENUE_CANCEL_AFTER_CONFIRMATION: "Cancelamento pela quadra após confirmação",
    VENUE_DECLINE: "Recusa da quadra",
    AVAILABILITY_FAILURE: "Falha de disponibilidade sobre reserva",
    T2_SLA_BREACH: "Resposta T2 fora do SLA",
    BOOKING_COMPLETED_CLEAN: "Conclusão sem incidente",
    CONTEST_UPHELD: "Contestação procedente",
}


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


@dataclass(frozen=True)
class ScoringEvent:
    """Evento já persistido, no formato mínimo que o cálculo precisa.

    ``reversed`` indica que uma contestação procedente reverteu o evento:
    ele continua na trilha, mas deixa de contar. ``effective_delta`` já inclui
    o multiplicador de reincidência da versão da régua que o gravou.
    ``booking_id`` aplica o limite por reserva de §2.5: quando a mesma reserva
    acumula fatos negativos, só o mais grave entra no score.
    """

    ref: str
    event_type: str
    effective_delta: float
    occurred_at: datetime
    reversed: bool = False
    booking_id: uuid.UUID | None = None


@dataclass(frozen=True)
class VenueScore:
    """Resultado do cálculo: score, amostra e status da leitura admin."""

    score: float
    qualifying_events: int
    status: str
    algorithm_version: str
    contributions: tuple[tuple[str, float], ...] = field(default=())

    def __post_init__(self) -> None:
        if not MIN_SCORE <= self.score <= MAX_SCORE:
            raise ValueError("score fora da escala da quadra")


def decay_weight(occurred_at: datetime, now: datetime) -> float:
    """Peso do evento: 1 no instante do fato, 0,5 a cada 90 dias, 0 após 180.

    O limite é ``> 180 dias``: um evento exatamente na borda da janela ainda
    conta, com peso 0,25, como manda o critério de aceite 3 da ADR.
    """

    age_days = (_aware(now) - _aware(occurred_at)).total_seconds() / 86_400.0
    if age_days <= 0:
        return 1.0
    if age_days > WINDOW_DAYS:
        return 0.0
    return math.pow(0.5, age_days / HALF_LIFE_DAYS)


def _month_key(moment: datetime) -> tuple[int, int]:
    local = _aware(moment)
    return local.year, local.month


def _severest_negative_by_booking(events: Sequence[ScoringEvent], now: datetime) -> set[str]:
    """Refs que sobrevivem ao limite por reserva de §2.5 regra 1.

    A mesma reserva pode gerar mais de um fato negativo auditável (um bloqueio
    e depois um cancelamento, por exemplo); o score usa apenas o mais grave,
    nunca a soma. Só eventos dentro da janela disputam a vaga.
    """

    severest: dict[uuid.UUID, ScoringEvent] = {}
    for event in events:
        if event.reversed or event.event_type not in NEGATIVE_EVENT_TYPES:
            continue
        if event.booking_id is None or decay_weight(event.occurred_at, now) <= 0:
            continue
        current = severest.get(event.booking_id)
        if current is None or event.effective_delta < current.effective_delta:
            severest[event.booking_id] = event
    return {event.ref for event in severest.values()}


def score_for_venue(events: Sequence[ScoringEvent], now: datetime) -> VenueScore:
    """Score da quadra a partir dos eventos, sem I/O.

    Regras aplicadas: eventos revertidos e eventos fora da janela não contam;
    o peso decai pela meia-vida; cada reserva contribui com um único fato
    negativo, o mais grave; cada mês tem teto de ganho por conclusão sem
    incidente; o resultado é limitado a [20, 100] e arredondado a duas casas.
    """

    moment = _aware(now)
    counted_negatives = _severest_negative_by_booking(events, moment)
    completions_per_month: dict[tuple[int, int], float] = {}
    total = 0.0
    qualifying = 0
    contributions: list[tuple[str, float]] = []

    for event in sorted(events, key=lambda item: (_aware(item.occurred_at), item.ref)):
        if event.reversed:
            continue
        if (
            event.event_type in NEGATIVE_EVENT_TYPES
            and event.booking_id is not None
            and event.ref not in counted_negatives
        ):
            continue
        weight = decay_weight(event.occurred_at, moment)
        if weight <= 0:
            continue
        delta = float(event.effective_delta)
        if event.event_type == BOOKING_COMPLETED_CLEAN and delta > 0:
            key = _month_key(event.occurred_at)
            used = completions_per_month.get(key, 0.0)
            if used >= MONTHLY_GAIN_CAP:
                continue
            completions_per_month[key] = used + delta
        contribution = delta * weight
        total += contribution
        qualifying += 1
        contributions.append((event.ref, round(contribution, 4)))

    score = round(min(MAX_SCORE, max(MIN_SCORE, BASE_SCORE + total)), 2)
    status = "active" if qualifying >= MIN_QUALIFYING_EVENTS else "insufficient_sample"
    return VenueScore(
        score=score,
        qualifying_events=qualifying,
        status=status,
        algorithm_version=ALGORITHM_VERSION,
        contributions=tuple(contributions),
    )


def negative_refs(events: Iterable[ScoringEvent]) -> Iterable[str]:
    """Refs dos eventos negativos não revertidos, para auditoria."""

    return (
        event.ref
        for event in events
        if event.event_type in NEGATIVE_EVENT_TYPES and not event.reversed
    )


__all__ = [
    "ALGORITHM_VERSION",
    "AVAILABILITY_FAILURE",
    "BASE_SCORE",
    "BOOKING_COMPLETED_CLEAN",
    "BOOKING_REF_SUFFIXES",
    "CONTEST_UPHELD",
    "EVENT_DELTAS",
    "EVENT_LABELS",
    "HALF_LIFE_DAYS",
    "MAX_SCORE",
    "MIN_QUALIFYING_EVENTS",
    "MIN_SCORE",
    "MONTHLY_GAIN_CAP",
    "NEGATIVE_EVENT_TYPES",
    "ScoringEvent",
    "T2_SLA_BREACH",
    "VENUE_CANCEL_AFTER_CONFIRMATION",
    "VENUE_DECLINE",
    "VenueScore",
    "WINDOW_DAYS",
    "decay_weight",
    "negative_refs",
    "score_for_venue",
]
