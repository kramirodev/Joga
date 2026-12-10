"""lobby fechado: partida casual vinculada ao lobby fechado (ADR 0081)

Revision ID: f6a7b8c9d0e2
Revises: f6a7b8c9d0e1
Create Date: 2026-12-10 00:00:00.000000

Aditiva e reversível, com uma exceção deliberada: ``matches.lobby_id`` passa a
aceitar nulo porque a partida do lobby fechado usa ``closed_lobby_id``. A check
``ck_matches_single_lobby_source`` garante que exatamente uma origem é
preenchida; partidas existentes continuam apontando para ``lobbies``. Não há
backfill: o lobby fechado só cria partida a partir da confirmação da reserva.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e2"
down_revision: str | Sequence[str] | None = "f6a7b8c9d0e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("matches", sa.Column("closed_lobby_id", sa.Uuid(), nullable=True))
    op.alter_column(
        "matches",
        "lobby_id",
        existing_type=sa.Uuid(),
        nullable=True,
    )
    op.create_foreign_key(
        op.f("fk_matches_closed_lobby_id_closed_lobbies"),
        "matches",
        "closed_lobbies",
        ["closed_lobby_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_unique_constraint(
        op.f("uq_matches_closed_lobby_id"),
        "matches",
        ["closed_lobby_id"],
    )
    op.create_check_constraint(
        op.f("ck_matches_single_lobby_source"),
        "matches",
        "(lobby_id IS NULL) <> (closed_lobby_id IS NULL)",
    )


def downgrade() -> None:
    # O schema antigo exige ``lobby_id``; partidas de lobby fechado não têm
    # como ser representadas, então são removidas antes de dropar a coluna.
    op.execute("DELETE FROM matches WHERE closed_lobby_id IS NOT NULL")
    op.drop_constraint(
        op.f("ck_matches_single_lobby_source"),
        "matches",
        type_="check",
    )
    op.drop_constraint(
        op.f("uq_matches_closed_lobby_id"),
        "matches",
        type_="unique",
    )
    op.drop_constraint(
        op.f("fk_matches_closed_lobby_id_closed_lobbies"),
        "matches",
        type_="foreignkey",
    )
    op.drop_column("matches", "closed_lobby_id")
    op.alter_column(
        "matches",
        "lobby_id",
        existing_type=sa.Uuid(),
        nullable=False,
    )
