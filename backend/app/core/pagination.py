"""Paginação keyset por ``(occurred_at DESC, id DESC)`` (Q-13, especificação §5 item 6).

Os endpoints financeiros aceitam ``after_id`` (próxima página, mais antiga) e
``before_id`` (página anterior, mais nova) além de ``offset``. O cursor é o
``id`` de uma linha **do mesmo escopo** da consulta: a âncora é resolvida no
banco, o que mantém o desempate por ``id`` quando várias linhas compartilham o
mesmo ``occurred_at``. Não há cursor opaco aqui porque a especificação de dados
financeiros nomeia ``after_id``/``before_id`` explicitamente.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import and_, or_


class CursorNotFound(Exception):
    """O ``after_id``/``before_id`` não existe no escopo da consulta."""


class ConflictingCursor(ValueError):
    """``after_id`` e ``before_id`` vieram na mesma requisição."""


def cursor_anchor(
    after_id: uuid.UUID | None,
    before_id: uuid.UUID | None,
) -> tuple[uuid.UUID, bool] | None:
    """Normaliza os parâmetros de cursor em ``(id, newer)``.

    ``newer=False`` para ``after_id`` (avançar para linhas mais antigas) e
    ``newer=True`` para ``before_id`` (voltar para linhas mais novas). Sem
    cursor devolve ``None`` e o chamador usa ``offset``.
    """

    if after_id is not None and before_id is not None:
        raise ConflictingCursor("after_id e before_id são mutuamente exclusivos")
    if after_id is not None:
        return after_id, False
    if before_id is not None:
        return before_id, True
    return None


def keyset_clause(
    occurred_at: Any,
    row_id: Any,
    anchor: tuple[datetime, uuid.UUID],
    *,
    newer: bool,
) -> Any:
    """Compara ``(occurred_at, id)`` com a âncora, desempatando por ``id``.

    A ordenação das páginas é sempre ``occurred_at DESC, id DESC``; ``newer``
    decide se a página anda para o passado (``after_id``) ou para o futuro
    (``before_id``).
    """

    moment, anchor_id = anchor
    if newer:
        return or_(occurred_at > moment, and_(occurred_at == moment, row_id > anchor_id))
    return or_(occurred_at < moment, and_(occurred_at == moment, row_id < anchor_id))


__all__ = ["ConflictingCursor", "CursorNotFound", "cursor_anchor", "keyset_clause"]
