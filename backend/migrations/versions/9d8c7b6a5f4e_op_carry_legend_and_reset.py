"""OP: carry, Lenda e reset (ADR 0092, Q-67 fase C)

Revision ID: 9d8c7b6a5f4e
Revises: e6a1b2c3d4f5
Create Date: 2026-12-10 00:00:00.000000

Migração aditiva: acrescenta os apoios de desempate da Lenda em
``player_season_op``, os campos de auditoria de promoção/queda em
``op_events`` e troca a unicidade ``(user_id, match_id)`` por
``(user_id, match_id, event_type)`` para que resultado e vaga de Lenda
convivam. O índice único parcial de ``season_reset`` torna o reset trimestral
idempotente por temporada/modalidade/jogador. Nenhum backfill é feito.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "9d8c7b6a5f4e"
down_revision: str | Sequence[str] | None = "e6a1b2c3d4f5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "player_season_op",
        sa.Column("legend_joined_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "player_season_op",
        sa.Column("entered_coroado_i_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        op.f("ck_player_season_op_lenda_coherent"),
        "player_season_op",
        "(elo = 'LENDA' AND lenda) "
        "OR (lenda = false AND (elo IS NULL OR elo IN "
        "('INICIADO', 'COMPETIDOR', 'CAMPEAO', 'COROADO')))",
    )

    op.add_column("op_events", sa.Column("op_before", sa.Integer(), nullable=True))
    op.add_column("op_events", sa.Column("elo_before", sa.String(length=12), nullable=True))
    op.add_column("op_events", sa.Column("elo_after", sa.String(length=12), nullable=True))
    op.add_column("op_events", sa.Column("subdivision_before", sa.SmallInteger(), nullable=True))
    op.add_column("op_events", sa.Column("subdivision_after", sa.SmallInteger(), nullable=True))
    op.add_column("op_events", sa.Column("convergence", sa.SmallInteger(), nullable=True))
    op.add_column("op_events", sa.Column("in_legend_after", sa.Boolean(), nullable=True))
    op.create_check_constraint(
        op.f("ck_op_events_convergence_range"),
        "op_events",
        "convergence IS NULL OR convergence BETWEEN -6 AND 6",
    )

    op.drop_constraint("uq_op_events_user_match", "op_events", type_="unique")
    op.create_unique_constraint(
        "uq_op_events_user_match_type",
        "op_events",
        ["user_id", "match_id", "event_type"],
    )
    op.create_index(
        "uq_op_events_season_reset",
        "op_events",
        ["user_id", "season_id", "format_id"],
        unique=True,
        postgresql_where=sa.text("event_type = 'season_reset'"),
        sqlite_where=sa.text("event_type = 'season_reset'"),
    )


def downgrade() -> None:
    op.drop_index("uq_op_events_season_reset", table_name="op_events")
    op.drop_constraint("uq_op_events_user_match_type", "op_events", type_="unique")
    op.create_unique_constraint("uq_op_events_user_match", "op_events", ["user_id", "match_id"])
    op.drop_constraint(op.f("ck_op_events_convergence_range"), "op_events", type_="check")
    op.drop_column("op_events", "in_legend_after")
    op.drop_column("op_events", "convergence")
    op.drop_column("op_events", "subdivision_after")
    op.drop_column("op_events", "subdivision_before")
    op.drop_column("op_events", "elo_after")
    op.drop_column("op_events", "elo_before")
    op.drop_column("op_events", "op_before")

    op.drop_constraint(
        op.f("ck_player_season_op_lenda_coherent"),
        "player_season_op",
        type_="check",
    )
    op.drop_column("player_season_op", "entered_coroado_i_at")
    op.drop_column("player_season_op", "legend_joined_at")
