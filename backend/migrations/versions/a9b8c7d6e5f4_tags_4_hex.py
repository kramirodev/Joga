"""tags de usuário e clã com 4 hexadecimais

Revision ID: a9b8c7d6e5f4
Revises: e6f7a8b9c0d1
Create Date: 2026-12-07 00:00:00.000000

Reduz ``users.tag`` e ``clans.tag`` para ``#`` + 4 hex. O backfill corta as
tags existentes em 4 hex e resolve duplicatas avançando deterministicamente no
espaço de 16^4, sem crescer o comprimento. A tag de clã passa a ser gerada
pelo servidor; não há restauração das tags longas no downgrade.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.engine import Connection

revision: str = "a9b8c7d6e5f4"
down_revision: str | Sequence[str] | None = "e6f7a8b9c0d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TAG_HEX = 4
TAG_SPACE = 16**TAG_HEX
HEX_CHARS = frozenset("0123456789ABCDEF")


def _core(tag: object, item_id: uuid.UUID) -> str:
    raw = str(tag or "").strip().lstrip("#").upper()
    hex_core = "".join(character for character in raw if character in HEX_CHARS)
    if len(hex_core) >= TAG_HEX:
        return hex_core[:TAG_HEX]
    return item_id.hex[:TAG_HEX].upper()


def _allocate(seed_core: str, used: set[str]) -> str:
    seed = int(seed_core, 16)
    for offset in range(TAG_SPACE):
        candidate = f"#{((seed + offset) % TAG_SPACE):0{TAG_HEX}X}"
        if candidate not in used:
            used.add(candidate)
            return candidate
    raise RuntimeError("tag backfill: espaço de 4 hex esgotado")


def _rewrite_tags(connection: Connection, table: str) -> None:
    rows = connection.execute(
        sa.text(f"SELECT id, tag FROM {table} ORDER BY created_at ASC, id ASC")
    ).all()
    used: set[str] = set()
    updates = [
        {"item_id": row.id, "tag": _allocate(_core(row.tag, uuid.UUID(str(row.id))), used)}
        for row in rows
    ]
    if updates:
        connection.execute(
            sa.text(f"UPDATE {table} SET tag = :tag WHERE id = :item_id"),
            updates,
        )


def _find_constraint(
    connection: Connection,
    table: str,
    contype: str,
    needle: str,
) -> str | None:
    rows = connection.execute(
        sa.text(
            "SELECT c.conname, pg_get_constraintdef(c.oid) AS definition "
            "FROM pg_constraint c "
            "JOIN pg_class t ON t.oid = c.conrelid "
            "JOIN pg_namespace n ON n.oid = t.relnamespace "
            "WHERE n.nspname = current_schema() AND t.relname = :table "
            "AND c.contype = :contype"
        ),
        {"table": table, "contype": contype},
    )
    for row in rows:
        if needle in str(row.definition).lower():
            return str(row.conname)
    return None


def upgrade() -> None:
    connection = op.get_bind()

    op.drop_index("uq_users_tag", table_name="users")
    _rewrite_tags(connection, "users")
    op.alter_column(
        "users",
        "tag",
        existing_type=sa.String(length=13),
        type_=sa.String(length=5),
        existing_nullable=False,
    )
    op.create_index("uq_users_tag", "users", ["tag"], unique=True)

    check_name = _find_constraint(connection, "clans", "c", "tag")
    if check_name is not None:
        op.drop_constraint(op.f(check_name), "clans", type_="check")
    unique_name = _find_constraint(connection, "clans", "u", "tag")
    if unique_name is not None:
        op.drop_constraint(op.f(unique_name), "clans", type_="unique")
    _rewrite_tags(connection, "clans")
    op.alter_column(
        "clans",
        "tag",
        existing_type=sa.String(length=8),
        type_=sa.String(length=5),
        existing_nullable=False,
    )
    op.create_unique_constraint(op.f("uq_clans_tag"), "clans", ["tag"])
    op.create_check_constraint(
        op.f("ck_clans_tag_length_valid"),
        "clans",
        "length(tag) = 5 AND substr(tag, 1, 1) = '#'",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_clans_tag_length_valid"), "clans", type_="check")
    op.alter_column(
        "clans",
        "tag",
        existing_type=sa.String(length=5),
        type_=sa.String(length=8),
        existing_nullable=False,
    )
    op.create_check_constraint(
        op.f("ck_clans_tag_length_valid"),
        "clans",
        "length(tag) BETWEEN 3 AND 8 AND substr(tag, 1, 1) = '#'",
    )

    op.alter_column(
        "users",
        "tag",
        existing_type=sa.String(length=5),
        type_=sa.String(length=13),
        existing_nullable=False,
    )
