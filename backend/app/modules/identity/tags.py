"""Tag pública do jogador, derivada do UUID e única.

O formato canônico é ``#`` + 4 hexadecimais maiúsculos (``#9F55``). Quando os
quatro primeiros hex já estão em uso, a alocação varre ``seed + offset`` no
mesmo espaço de 4 hex, sem crescer a tag. O índice único de ``users.tag`` é a
autoridade final da unicidade.
"""

from __future__ import annotations

import uuid
from collections.abc import Collection, Iterator
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

TAG_PREFIX = "#"
TAG_HEX = 4
TAG_MAX_LENGTH = TAG_HEX + len(TAG_PREFIX)
TAG_SPACE = 16**TAG_HEX
TAG_SCAN_LIMIT = TAG_SPACE


def tag_from_uuid(user_id: uuid.UUID) -> str:
    """Prefixo canônico de 4 hexadecimais maiúsculos do UUID, com ``#``."""

    return f"{TAG_PREFIX}{user_id.hex[:TAG_HEX].upper()}"


def tag_candidates(user_id: uuid.UUID) -> Iterator[str]:
    """Sequência determinística de tags de 4 hex a partir do UUID.

    Começa no prefixo natural e avança circularmente no espaço de 65.536 tags.
    """

    seed = int(user_id.hex[:TAG_HEX], 16)
    for offset in range(TAG_SCAN_LIMIT):
        yield f"{TAG_PREFIX}{((seed + offset) % TAG_SPACE):0{TAG_HEX}X}"


def default_user_tag(context: Any) -> str:
    """Valor padrão de ``User.tag`` para criação direta do modelo."""

    user_id = context.get_current_parameters().get("id")
    if not isinstance(user_id, uuid.UUID):
        raise ValueError("tag do usuário exige id UUID")
    return tag_from_uuid(user_id)


def next_available_tag(
    session: Session,
    user_id: uuid.UUID,
    *,
    reserved: Collection[str] = (),
) -> str:
    """Primeira tag livre no espaço de 4 hex, sem mudar o comprimento.

    ``reserved`` cobre tags de usuários ainda pendentes no mesmo flush, que
    ainda não existem na consulta ao banco.
    """

    # Import local para evitar ciclo: o modelo importa este módulo.
    from app.modules.identity.models import User

    taken = set(reserved)
    for candidate in tag_candidates(user_id):
        if candidate in taken:
            continue
        if session.scalar(select(User.id).where(User.tag == candidate)) is None:
            return candidate
    raise RuntimeError("não foi possível alocar uma tag única para o usuário")


__all__ = [
    "TAG_HEX",
    "TAG_MAX_LENGTH",
    "TAG_PREFIX",
    "TAG_SCAN_LIMIT",
    "TAG_SPACE",
    "default_user_tag",
    "next_available_tag",
    "tag_candidates",
    "tag_from_uuid",
]
