"""MMR casual separado do ranqueado

Revision ID: f3a4b5c6d7e8
Revises: c0d1e2f3a4b5
Create Date: 2026-11-29 00:00:00.000000

Aditiva: cria ``casual_rating_accounts``, o Elo interno do pareamento casual por
usuário e formato. Não altera ``rating_accounts``, ``rating_events`` nem expõe
o valor em API. ``last_match_id`` guarda a última partida aplicada e torna a
reexecução do resultado um no-op.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f3a4b5c6d7e8"
down_revision: str | Sequence[str] | None = "d1e2f3a4b5c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "casual_rating_accounts",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("format_id", sa.Uuid(), nullable=False),
        sa.Column("rating", sa.Float(), nullable=False),
        sa.Column("matches_played", sa.Integer(), nullable=False),
        sa.Column("last_match_id", sa.Uuid(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["format_id"],
            ["sport_formats.id"],
            name=op.f("fk_casual_rating_accounts_format_id_sport_formats"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["last_match_id"],
            ["matches.id"],
            name=op.f("fk_casual_rating_accounts_last_match_id_matches"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_casual_rating_accounts_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "user_id",
            "format_id",
            name=op.f("pk_casual_rating_accounts"),
        ),
        sa.CheckConstraint(
            "matches_played >= 0",
            name=op.f("ck_casual_rating_accounts_casual_matches_played_non_negative"),
        ),
    )
    op.create_index(
        "ix_casual_rating_account_format_rating",
        "casual_rating_accounts",
        ["format_id", "rating"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_casual_rating_account_format_rating",
        table_name="casual_rating_accounts",
    )
    op.drop_table("casual_rating_accounts")
