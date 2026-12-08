"""Lock de drenagem da Outbox de analytics entre API e worker.

A Outbox pode ser drenada pela task inline da API e pelo worker agendado. O
advisory lock do PostgreSQL garante que apenas um ciclo seleciona e envia
eventos por vez, sem tabela de coordenação nem transação longa. Em SQLite
(suíte de testes) o lock não existe e o ciclo é sempre concedido.

A chave é exclusiva de analytics e não pode colidir com a de e-mail
(``EMAIL_DRAIN_LOCK_KEY``): os dois drenadores precisam rodar em paralelo.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine

logger = logging.getLogger("joga.analytics")

# Chave estável (int8) exclusiva da drenagem de analytics. Não reutilizar.
ANALYTICS_DRAIN_LOCK_KEY = 4_426_433_102


def _lock_engine(bind: Engine | Connection) -> Engine:
    return bind.engine if isinstance(bind, Connection) else bind


@contextmanager
def analytics_drain_lock(bind: Engine | Connection) -> Iterator[bool]:
    """Tenta o lock; devolve ``False`` quando outro processo já está drenando.

    O lock é de sessão no PostgreSQL e precisa ser liberado explicitamente: sem
    isso, a conexão devolvida ao pool continuaria segurando a drenagem.
    """
    engine = _lock_engine(bind)
    if engine.dialect.name != "postgresql":
        yield True
        return

    with engine.connect() as connection:
        acquired = bool(
            connection.execute(
                text("SELECT pg_try_advisory_lock(:key)"),
                {"key": ANALYTICS_DRAIN_LOCK_KEY},
            ).scalar()
        )
        if not acquired:
            connection.rollback()
            yield False
            return
        try:
            yield True
        finally:
            try:
                connection.execute(
                    text("SELECT pg_advisory_unlock(:key)"),
                    {"key": ANALYTICS_DRAIN_LOCK_KEY},
                )
                connection.commit()
            except Exception:
                # A conexão caiu: o servidor libera o lock ao encerrar a sessão.
                logger.warning("analytics: falha ao liberar o lock de drenagem", exc_info=True)


__all__ = ["ANALYTICS_DRAIN_LOCK_KEY", "analytics_drain_lock"]
