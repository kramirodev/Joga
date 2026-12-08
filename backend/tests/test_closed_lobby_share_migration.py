"""Cadeia da migração da cota solidária (ADR 0083), sem banco."""

from __future__ import annotations

import ast
from pathlib import Path

try:  # O helper pode não existir em branches antigos.
    from tests.migration_head import current_alembic_head
except ImportError:  # pragma: no cover - fallback derivado do grafo local
    current_alembic_head = None

VERSIONS = Path(__file__).resolve().parents[1] / "migrations" / "versions"
NEW_REVISION = "d2e3f4a5b6c7"
PREVIOUS_REVISION = "b0c1d2e3f4a5"


def _literal(node: ast.AST) -> str | tuple[str, ...] | None:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Tuple):
        values = tuple(
            element.value
            for element in node.elts
            if isinstance(element, ast.Constant) and isinstance(element.value, str)
        )
        return values
    return None


def _graph() -> tuple[dict[str, str | tuple[str, ...] | None], set[str]]:
    revisions: dict[str, str | tuple[str, ...] | None] = {}
    for path in VERSIONS.glob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        values: dict[str, str | tuple[str, ...] | None] = {}
        for node in tree.body:
            if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                if node.target.id in {"revision", "down_revision"}:
                    values[node.target.id] = _literal(node.value)
        revision = values.get("revision")
        if not isinstance(revision, str):
            continue
        revisions[revision] = values.get("down_revision")
    parents: set[str] = set()
    for value in revisions.values():
        if isinstance(value, tuple):
            parents.update(value)
        elif isinstance(value, str):
            parents.add(value)
    return revisions, set(revisions) - parents


def _ancestors(
    revisions: dict[str, str | tuple[str, ...] | None],
    revision: str,
) -> set[str]:
    found: set[str] = set()
    pending = [revision]
    while pending:
        current = pending.pop()
        parent = revisions.get(current)
        if isinstance(parent, tuple):
            pending.extend(parent)
        elif isinstance(parent, str) and parent not in found:
            found.add(parent)
            pending.append(parent)
    return found


def test_share_offer_migration_has_single_head_and_expected_parent() -> None:
    revisions, heads = _graph()

    assert revisions[NEW_REVISION] == PREVIOUS_REVISION

    # Não fixa o hash do head: migrações posteriores podem empilhar em cima.
    if current_alembic_head is not None:
        head = current_alembic_head()
        assert head in revisions
    else:  # pragma: no cover - só quando o helper não está presente
        assert len(heads) == 1
        head = next(iter(heads))

    assert NEW_REVISION == head or NEW_REVISION in _ancestors(revisions, head)


def test_previous_head_already_contains_the_clan_migration() -> None:
    revisions, _ = _graph()

    assert "3b25be23dfba" in _ancestors(revisions, PREVIOUS_REVISION)


def test_share_offer_migration_is_additive_and_reversible() -> None:
    path = VERSIONS / f"{NEW_REVISION}_closed_lobby_share_offers.py"
    source = path.read_text(encoding="utf-8")

    assert '"closed_lobby_share_offers"' in source
    assert "op.create_table(" in source
    assert 'op.drop_table("closed_lobby_share_offers")' in source
    # A migração não reescreve as tabelas do rateio 2B2.
    assert 'op.alter_column("closed_lobby_settlements"' not in source
    assert 'op.drop_table("closed_lobby_settlements")' not in source
