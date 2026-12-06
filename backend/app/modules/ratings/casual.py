"""Elo relaxado do MMR casual, separado do MMR ranqueado (Glicko-2).

O casual serve apenas ao pareamento recreativo: nunca é exposto publicamente,
nunca altera ``rating_accounts`` e nunca alimenta divisão, temporada ou ranking.
A fórmula é Elo simples por equipe (média), com ``K = 40`` para convergir mais
rápido que o ranqueado.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

CASUAL_K_FACTOR = 40.0
CASUAL_RATING_SCALE = 400.0
CASUAL_DEFAULT_RATING = 1500.0

# Mesmo mapa do MMR ranqueado: a primeira partida casual herda o nível do perfil
# no formato. Sem perfil, usa o default histórico.
CASUAL_INITIAL_RATING_BY_LEVEL = {
    "beginner": 1200.0,
    "intermediate": 1500.0,
    "advanced": 1800.0,
}


@dataclass(frozen=True)
class CasualRatingUpdate:
    """Variação de Elo de um jogador em uma partida casual."""

    rating_before: float
    rating_after: float
    expected_score: float
    delta: float
    result: str


def casual_initial_rating(level: str | None) -> float:
    """Rating casual inicial pelo nível do perfil no formato."""
    return CASUAL_INITIAL_RATING_BY_LEVEL.get(level or "", CASUAL_DEFAULT_RATING)


def casual_expected_score(rating: float, opponent_rating: float) -> float:
    """Probabilidade esperada de vitória no Elo casual."""
    return 1.0 / (1.0 + 10 ** ((opponent_rating - rating) / CASUAL_RATING_SCALE))


def rate_casual_match(
    team_1: Sequence[float],
    team_2: Sequence[float],
    *,
    result: str,
) -> list[CasualRatingUpdate]:
    """Calcula o Elo de cada jogador a partir do estado pré-partida.

    Cada equipe entra como a média dos seus jogadores e todos os membros recebem
    a mesma variação. Devolve as atualizações na ordem equipe 1, equipe 2.
    """
    if result not in ("TEAM_1", "TEAM_2", "DRAW"):
        raise ValueError("resultado inválido")
    if not team_1 or not team_2:
        raise ValueError("equipe sem jogadores")

    average_1 = sum(team_1) / len(team_1)
    average_2 = sum(team_2) / len(team_2)
    expected_1 = casual_expected_score(average_1, average_2)
    expected_2 = 1.0 - expected_1

    if result == "TEAM_1":
        score_1, score_2 = 1.0, 0.0
    elif result == "TEAM_2":
        score_1, score_2 = 0.0, 1.0
    else:
        score_1 = score_2 = 0.5

    delta_1 = CASUAL_K_FACTOR * (score_1 - expected_1)
    delta_2 = CASUAL_K_FACTOR * (score_2 - expected_2)
    updates = [_update(rating, expected_1, delta_1, score_1) for rating in team_1]
    updates.extend(_update(rating, expected_2, delta_2, score_2) for rating in team_2)
    return updates


def _update(
    rating: float,
    expected_score: float,
    delta: float,
    score: float,
) -> CasualRatingUpdate:
    return CasualRatingUpdate(
        rating_before=rating,
        rating_after=rating + delta,
        expected_score=expected_score,
        delta=delta,
        result="WIN" if score > 0.5 else "LOSS" if score < 0.5 else "DRAW",
    )
