"""honra pós-partida: votos e submissão (ADR 0084)

Revision ID: b0c1d2e3f4a5
Revises: a9b8c7d6e5f4
Create Date: 2026-12-07 00:00:00.000000

Aditiva e reversível. ``match_honors`` guarda 0–2 honras por votante e
``match_honor_submissions`` garante uma submissão única por partida/votante,
inclusive quando o jogador pula.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b0c1d2e3f4a5"
down_revision: str | Sequence[str] | None = "a9b8c7d6e5f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "match_honors",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.Uuid(), nullable=False),
        sa.Column("voter_id", sa.Uuid(), nullable=False),
        sa.Column("honoree_id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("voter_id <> honoree_id", name=op.f("ck_match_honors_distinct_users")),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name="fk_match_honors_match_id_matches",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["voter_id"],
            ["users.id"],
            name="fk_match_honors_voter_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["honoree_id"],
            ["users.id"],
            name="fk_match_honors_honoree_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_match_honors"),
        sa.UniqueConstraint(
            "match_id",
            "voter_id",
            "honoree_id",
            name="uq_match_honors_vote",
        ),
    )
    op.create_index(
        "ix_match_honors_match_voter",
        "match_honors",
        ["match_id", "voter_id"],
    )
    op.create_index(
        "ix_match_honors_honoree",
        "match_honors",
        ["honoree_id", "created_at"],
    )

    op.create_table(
        "match_honor_submissions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.Uuid(), nullable=False),
        sa.Column("voter_id", sa.Uuid(), nullable=False),
        sa.Column(
            "submitted_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "skipped",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name="fk_match_honor_submissions_match_id_matches",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["voter_id"],
            ["users.id"],
            name="fk_match_honor_submissions_voter_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_match_honor_submissions"),
        sa.UniqueConstraint(
            "match_id",
            "voter_id",
            name="uq_match_honor_submissions_voter",
        ),
    )
    op.create_index(
        "ix_match_honor_submissions_match",
        "match_honor_submissions",
        ["match_id", "submitted_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_match_honor_submissions_match",
        table_name="match_honor_submissions",
    )
    op.drop_table("match_honor_submissions")
    op.drop_index("ix_match_honors_honoree", table_name="match_honors")
    op.drop_index("ix_match_honors_match_voter", table_name="match_honors")
    op.drop_table("match_honors")
