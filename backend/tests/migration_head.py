"""Head único da cadeia de migrações, derivado dos scripts do Alembic.

Os testes de migração não fixam mais o hash da última revisão: qualquer
migração nova muda o head. ``ScriptDirectory.get_current_head()`` levanta erro
quando existem múltiplos heads, o que deve falhar o teste em vez de esconder
uma cadeia quebrada.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

BACKEND_ROOT = Path(__file__).resolve().parents[1]


@lru_cache(maxsize=1)
def current_alembic_head() -> str:
    """Retorna o head atual lendo ``backend/alembic.ini`` e seus scripts."""

    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    script = ScriptDirectory.from_config(config)
    head = script.get_current_head()
    if head is None:
        raise RuntimeError("Alembic sem revisão head")
    return head
