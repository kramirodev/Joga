"""OP: colocação e tipo de evento (ADR 0092, Q-67 fase B)

Revision ID: 8f3a1c9d2e4b
Revises: 7c1e9a2b4d6f
Create Date: 2026-12-10 00:00:00.000000

Migração aditiva: acrescenta a contagem de colocação por temporada/modalidade
e ``placed_at`` em ``player_season_op``, e o ``event_type`` em ``op_events``.
Nenhum backfill é feito; a primeira temporada com OP começa vazia.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "8f3a1c9d2e4b"
down_revision: str | Sequence[str] | None = "7c1e9a2b4d6f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "player_season_op",
        sa.Column("placement_matches", sa.SmallInteger(), server_default="0", nullable=False),
    )
    op.add_column(
        "player_season_op",
        sa.Column("placed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        op.f("ck_player_season_op_placement_matches_range"),
        "player_season_op",
        "placement_matches BETWEEN 0 AND 5",
    )
    op.add_column(
        "op_events",
        sa.Column(
            "event_type",
            sa.String(length=24),
            server_default="ranked_match",
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("op_events", "event_type")
    op.drop_constraint(
        op.f("ck_player_season_op_placement_matches_range"),
        "player_season_op",
        type_="check",
    )
    op.drop_column("player_season_op", "placed_at")
    op.drop_column("player_season_op", "placement_matches")
