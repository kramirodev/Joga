"""OP: estado por temporada e ledger append-only (ADR 0092, Q-48 fase A)

Revision ID: 7c1e9a2b4d6f
Revises: f6a7b8c9d0e1
Create Date: 2026-12-10 00:00:00.000000

Migração aditiva: cria ``player_season_op`` e ``op_events`` com constraints e
índices. Nenhuma tabela existente é alterada, nenhum backfill é feito e nenhum
cálculo, colocação ou leitura é implementado nesta fase.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7c1e9a2b4d6f"
down_revision: str | Sequence[str] | None = "f6a7b8c9d0e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "player_season_op",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("format_id", sa.Uuid(), nullable=False),
        sa.Column("season_id", sa.Uuid(), nullable=False),
        sa.Column("elo", sa.String(length=12), nullable=True),
        sa.Column("subdivision", sa.SmallInteger(), nullable=True),
        sa.Column("op", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "lenda",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "elo IS NULL OR elo IN ('INICIADO', 'COMPETIDOR', 'CAMPEAO', 'COROADO', 'LENDA')",
            name=op.f("ck_player_season_op_elo_valid"),
        ),
        sa.CheckConstraint(
            "(elo IS NULL AND subdivision IS NULL) "
            "OR (elo = 'LENDA' AND subdivision IS NULL) "
            "OR (elo IN ('INICIADO', 'COMPETIDOR', 'CAMPEAO', 'COROADO') "
            "AND subdivision IS NOT NULL AND subdivision BETWEEN 1 AND 4)",
            name=op.f("ck_player_season_op_subdivision_valid"),
        ),
        sa.CheckConstraint(
            "op >= 0",
            name=op.f("ck_player_season_op_op_non_negative"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_player_season_op_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["format_id"],
            ["sport_formats.id"],
            name=op.f("fk_player_season_op_format_id_sport_formats"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["season_id"],
            ["seasons.id"],
            name=op.f("fk_player_season_op_season_id_seasons"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", "format_id", "season_id"),
    )
    op.create_index(
        "ix_player_season_op_format_season_op",
        "player_season_op",
        ["format_id", "season_id", "op"],
    )

    op.create_table(
        "op_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("format_id", sa.Uuid(), nullable=False),
        sa.Column("season_id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.Uuid(), nullable=True),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("op_after", sa.Integer(), nullable=False),
        sa.Column("expected", sa.Numeric(precision=6, scale=4), nullable=True),
        sa.Column("mmr_before", sa.Numeric(precision=10, scale=4), nullable=True),
        sa.Column("mmr_after", sa.Numeric(precision=10, scale=4), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_op_events_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["format_id"],
            ["sport_formats.id"],
            name=op.f("fk_op_events_format_id_sport_formats"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["season_id"],
            ["seasons.id"],
            name=op.f("fk_op_events_season_id_seasons"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name=op.f("fk_op_events_match_id_matches"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "match_id", name="uq_op_events_user_match"),
    )
    op.create_index("ix_op_events_user_id", "op_events", ["user_id"])
    op.create_index("ix_op_events_format_id", "op_events", ["format_id"])
    op.create_index("ix_op_events_season_id", "op_events", ["season_id"])
    op.create_index(
        "ix_op_events_user_season_created",
        "op_events",
        ["user_id", "season_id", "created_at"],
    )
    op.create_index(
        "ix_op_events_season_format_created",
        "op_events",
        ["season_id", "format_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_table("op_events")
    op.drop_table("player_season_op")
