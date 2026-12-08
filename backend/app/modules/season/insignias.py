"""Catálogo canônico das insígnias de temporada (docs/product/ELOS_E_INSIGNIAS.md).

O servidor é a fonte de verdade da coleção: nomes, descrição, critério e arte
vêm daqui, não do cliente. O documento aprovado traz apenas nome e descrição;
o critério é a própria descrição de como obter (sem números além dos que o
documento já fixa). A ordem da tupla é a ordem de exibição no app.

`earned` é derivado de ``player_badges``. O Honrado é o badge ``honored_*``
com nome equivalente; as outras seis são badges com nome equivalente
(maiúsculas e acentos normalizados). Enquanto não houver emissão implementada
para as demais, elas aparecem como bloqueadas.
"""

from __future__ import annotations

import unicodedata
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.season.models import Badge, PlayerBadge, Season

HONORED_CODE = "o-honrado"
HONORED_NAME = "O Honrado"
HONORED_PREFIX = "honored_"


@dataclass(frozen=True)
class Insignia:
    """Definição imutável de uma insígnia do catálogo."""

    code: str
    name: str
    description: str
    criteria: str
    art_ref: str


# Ordem fixa, determinística e igual à tabela aprovada do documento.
INSIGNIAS: tuple[Insignia, ...] = (
    Insignia(
        code="trono",
        name="Trono",
        description=(
            "Reconhece quem terminou a temporada entre os 10 primeiros do ranking "
            "de um formato, com o mínimo de partidas ranqueadas exigido."
        ),
        criteria=(
            "Reconhece quem terminou a temporada entre os 10 primeiros do ranking "
            "de um formato, com o mínimo de partidas ranqueadas exigido."
        ),
        art_ref="insignias/trono",
    ),
    Insignia(
        code="estandarte",
        name="Estandarte",
        description=(
            "Reconhece o jogador que sustentou um clã de alto desempenho: membro "
            "do clã que terminou a temporada no top 3, com o mínimo de partidas "
            "disputadas pelo clã."
        ),
        criteria=(
            "Reconhece o jogador que sustentou um clã de alto desempenho: membro "
            "do clã que terminou a temporada no top 3, com o mínimo de partidas "
            "disputadas pelo clã."
        ),
        art_ref="insignias/estandarte",
    ),
    Insignia(
        code="cacador-de-gigantes",
        name="Caçador de Gigantes",
        description=(
            "Reconhece quem venceu, na mesma temporada, um número mínimo de "
            "partidas contra adversários de divisão superior, já colocados, em "
            "partidas ranqueadas válidas."
        ),
        criteria=(
            "Reconhece quem venceu, na mesma temporada, um número mínimo de "
            "partidas contra adversários de divisão superior, já colocados, em "
            "partidas ranqueadas válidas."
        ),
        art_ref="insignias/cacador-de-gigantes",
    ),
    Insignia(
        code="coringa",
        name="Coringa",
        description=(
            "Reconhece quem competiu — não apenas jogou — em três ou mais "
            "modalidades na mesma temporada, com mínimo de partidas e de vitórias "
            "em cada uma."
        ),
        criteria=(
            "Reconhece quem competiu — não apenas jogou — em três ou mais "
            "modalidades na mesma temporada, com mínimo de partidas e de vitórias "
            "em cada uma."
        ),
        art_ref="insignias/coringa",
    ),
    Insignia(
        code="palavra-dada",
        name="Palavra Dada",
        description=(
            "Reconhece quem aparece: sequência de partidas confirmadas sem "
            "ausência injustificada e sem cancelamento de última hora, com "
            "presença verificada."
        ),
        criteria=(
            "Reconhece quem aparece: sequência de partidas confirmadas sem "
            "ausência injustificada e sem cancelamento de última hora, com "
            "presença verificada."
        ),
        art_ref="insignias/palavra-dada",
    ),
    Insignia(
        code="fundador",
        name="Fundador",
        description=(
            "Reconhece quem estava no começo. Emitida uma única vez, na primeira "
            "temporada, e nunca reemitida."
        ),
        criteria=(
            "Reconhece quem estava no começo. Emitida uma única vez, na primeira "
            "temporada, e nunca reemitida."
        ),
        art_ref="insignias/fundador",
    ),
    Insignia(
        code="o-honrado",
        name="O Honrado",
        description=(
            "Reconhece quem foi honrado pelos outros jogadores: honra recebida em "
            "5 partidas diferentes, de pelo menos 8 jogadores diferentes, com no "
            "mínimo 10 partidas válidas na temporada."
        ),
        criteria=(
            "Reconhece quem foi honrado pelos outros jogadores: honra recebida em "
            "5 partidas diferentes, de pelo menos 8 jogadores diferentes, com no "
            "mínimo 10 partidas válidas na temporada."
        ),
        art_ref="insignias/o-honrado",
    ),
)


@dataclass(frozen=True)
class PlayerInsignia:
    """Insígnia do catálogo com o estado do jogador."""

    insignia: Insignia
    earned: bool
    season_code: str | None
    equipped_slot: int | None
    awarded_at: datetime | None
    # Id do badge equipável, o mesmo ``badge_id`` de ``GET /me/progress/badges``
    # e o que ``PUT /me/progress/badges/equip`` aceita. ``None`` se bloqueada.
    badge_id: uuid.UUID | None = None


def normalize_insignia_name(value: str) -> str:
    """Forma comparável do nome: sem acentos nem diferença de caixa."""

    decomposed = unicodedata.normalize("NFKD", value)
    without_marks = "".join(char for char in decomposed if not unicodedata.combining(char))
    return " ".join(without_marks.casefold().split())


def list_player_insignias(session: Session, user_id: uuid.UUID) -> list[PlayerInsignia]:
    """Coleção completa na ordem fixa do catálogo, em uma única consulta.

    Vários badges podem corresponder à mesma insígnia (temporadas distintas).
    Vale o mais recente por ``awarded_at``; empate é desfeito pelo código do
    badge para manter a resposta determinística.
    """

    rows = session.execute(
        select(PlayerBadge, Badge, Season)
        .join(Badge, Badge.id == PlayerBadge.badge_id)
        .outerjoin(Season, Season.id == Badge.season_id)
        .where(PlayerBadge.user_id == user_id)
        .order_by(PlayerBadge.awarded_at.desc(), Badge.code.asc())
    ).all()

    by_name = {
        normalize_insignia_name(insignia.name): insignia
        for insignia in INSIGNIAS
        if insignia.code != HONORED_CODE
    }
    honored_name = normalize_insignia_name(HONORED_NAME)

    elected: dict[str, PlayerInsignia] = {}
    for record, badge, season in rows:
        matched: Insignia | None
        if badge.code.startswith(HONORED_PREFIX):
            if normalize_insignia_name(badge.name) != honored_name:
                continue
            matched = next(item for item in INSIGNIAS if item.code == HONORED_CODE)
        else:
            matched = by_name.get(normalize_insignia_name(badge.name))
            if matched is None:
                continue
        if matched.code in elected:
            continue
        elected[matched.code] = PlayerInsignia(
            insignia=matched,
            earned=True,
            season_code=season.code if season is not None else None,
            equipped_slot=record.equipped_slot,
            awarded_at=record.awarded_at,
            badge_id=record.badge_id,
        )

    return [
        elected.get(
            insignia.code,
            PlayerInsignia(
                insignia=insignia,
                earned=False,
                season_code=None,
                equipped_slot=None,
                awarded_at=None,
                badge_id=None,
            ),
        )
        for insignia in INSIGNIAS
    ]


__all__ = [
    "HONORED_CODE",
    "HONORED_NAME",
    "HONORED_PREFIX",
    "INSIGNIAS",
    "Insignia",
    "PlayerInsignia",
    "list_player_insignias",
    "normalize_insignia_name",
]
