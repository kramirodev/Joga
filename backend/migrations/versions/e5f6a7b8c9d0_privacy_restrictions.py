"""Sinais de instalação e alvos de restrição anti-fuga (ADR 0091)

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2026-12-09 00:00:00.000000

Migração aditiva: cria a tabela de sinais de instalação por conta e a tabela de
alvos de restrição hasheados. Nenhuma tabela existente muda de significado e
nenhum backfill é executado. O downgrade remove apenas as duas tabelas novas.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e5f6a7b8c9d0"
down_revision: str | Sequence[str] | None = "d4e5f6a7b8c9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "user_installation_signals",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("installation_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "first_seen",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "last_seen",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "installation_hash",
            name="uq_user_installation_signals_user_hash",
        ),
    )
    op.create_index(
        "ix_user_installation_signals_user_id",
        "user_installation_signals",
        ["user_id"],
    )
    op.create_index(
        "ix_user_installation_signals_hash",
        "user_installation_signals",
        ["installation_hash"],
    )

    op.create_table(
        "user_restriction_targets",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("signal_type", sa.String(length=20), nullable=False),
        sa.Column("signal_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "signal_type IN ('email', 'phone', 'installation')",
            name="signal_type_valid",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_user_restriction_targets_user_id",
        "user_restriction_targets",
        ["user_id"],
    )
    op.create_index(
        "ix_user_restriction_targets_signal",
        "user_restriction_targets",
        ["signal_type", "signal_hash"],
    )
    op.create_index(
        "uq_user_restriction_targets_active",
        "user_restriction_targets",
        ["user_id", "signal_type", "signal_hash"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
        sqlite_where=sa.text("revoked_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_user_restriction_targets_active",
        table_name="user_restriction_targets",
    )
    op.drop_index(
        "ix_user_restriction_targets_signal",
        table_name="user_restriction_targets",
    )
    op.drop_index(
        "ix_user_restriction_targets_user_id",
        table_name="user_restriction_targets",
    )
    op.drop_table("user_restriction_targets")

    op.drop_index(
        "ix_user_installation_signals_hash",
        table_name="user_installation_signals",
    )
    op.drop_index(
        "ix_user_installation_signals_user_id",
        table_name="user_installation_signals",
    )
    op.drop_table("user_installation_signals")
