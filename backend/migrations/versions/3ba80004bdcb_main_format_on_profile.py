"""esporte principal no perfil (elo por esporte)

Revision ID: 3ba80004bdcb
Revises: 9d8c7b6a5f4e
Create Date: 2026-12-11 00:00:00.000000

Migração aditiva: o perfil do jogador passa a guardar qual formato esportivo é
o principal (o elo exibido). Não há backfill: contas antigas ficam com
``main_format_id`` nulo e a leitura cai no primeiro formato do jogador, em
ordem estável (``created_at``, ``id``). A FK usa ``ON DELETE SET NULL`` para
preservar o perfil caso um formato do catálogo seja removido.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "3ba80004bdcb"
down_revision: str | Sequence[str] | None = "9d8c7b6a5f4e"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "user_profiles",
        sa.Column("main_format_id", sa.Uuid(), nullable=True),
    )
    op.create_foreign_key(
        op.f("fk_user_profiles_main_format_id_sport_formats"),
        "user_profiles",
        "sport_formats",
        ["main_format_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_user_profiles_main_format_id"),
        "user_profiles",
        ["main_format_id"],
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_user_profiles_main_format_id"), table_name="user_profiles")
    op.drop_constraint(
        op.f("fk_user_profiles_main_format_id_sport_formats"),
        "user_profiles",
        type_="foreignkey",
    )
    op.drop_column("user_profiles", "main_format_id")
