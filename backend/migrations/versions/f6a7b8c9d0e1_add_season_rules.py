"""season_rules: trilha curta e teto diário por temporada (Q-47)

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2026-12-10 00:00:00.000000

Migração aditiva: cria apenas a tabela de parâmetros por temporada. Nenhuma
linha é criada para 2026-Q4 nem para temporadas anteriores. A ausência de
regra significa trilha legada de 30 níveis, 150 XP por nível e teto de 1.000
XP por dia; as temporadas novas recebem a regra no seed da aplicação.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e1"
down_revision: str | Sequence[str] | None = "e5f6a7b8c9d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "season_rules",
        sa.Column("season_id", sa.Uuid(), nullable=False),
        sa.Column(
            "daily_xp_cap",
            sa.Integer(),
            server_default=sa.text("500"),
            nullable=False,
        ),
        sa.Column(
            "total_xp",
            sa.Integer(),
            server_default=sa.text("2400"),
            nullable=False,
        ),
        sa.Column(
            "levels_count",
            sa.SmallInteger(),
            server_default=sa.text("8"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("daily_xp_cap > 0", name="daily_xp_cap_positive"),
        sa.CheckConstraint("total_xp > 0", name="total_xp_positive"),
        sa.CheckConstraint("levels_count BETWEEN 1 AND 30", name="levels_count_valid"),
        sa.ForeignKeyConstraint(["season_id"], ["seasons.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("season_id"),
    )


def downgrade() -> None:
    op.drop_table("season_rules")
