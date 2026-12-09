"""índice de confiabilidade comercial da quadra (ADR 0090)

Revision ID: d4e5f6a7b8c9
Revises: c3d4e5f6a7b8
Create Date: 2026-12-08 00:00:00.000000

Migração aditiva: cria apenas a fonte append-only de eventos por quadra e a
conta derivada (cache reconstruível). Nenhuma tabela existente muda de
significado, nenhum score é gravado e nenhum backfill acontece. O downgrade
remove as duas tabelas novas e deixa reservas, ledger e Trust Factor do jogador
intactos.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d4e5f6a7b8c9"
down_revision: str | Sequence[str] | None = "c3d4e5f6a7b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EVENT_TYPES = (
    "'venue_cancel_after_confirmation', 'venue_decline', 'availability_failure', "
    "'t2_sla_breach', 'booking_completed_clean', 'contest_upheld'"
)


def upgrade() -> None:
    op.create_table(
        "venue_trust_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("venue_space_id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=True),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column("base_delta", sa.SmallInteger(), nullable=False),
        sa.Column("multiplier", sa.Float(), server_default=sa.text("1.0"), nullable=False),
        sa.Column("effective_delta", sa.Float(), nullable=False),
        sa.Column("ref", sa.String(length=120), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("reversed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reversal_of_event_id", sa.Uuid(), nullable=True),
        sa.Column("reversal_reason", sa.String(length=200), nullable=True),
        sa.Column("decided_by_operator_id", sa.Uuid(), nullable=True),
        sa.Column(
            "source", sa.String(length=10), server_default=sa.text("'system'"), nullable=False
        ),
        sa.Column(
            "algorithm_version",
            sa.String(length=20),
            server_default=sa.text("'venue_trust_v1'"),
            nullable=False,
        ),
        sa.Column("details", sa.JSON(), nullable=True),
        sa.CheckConstraint(f"event_type IN ({EVENT_TYPES})", name="event_type_valid"),
        sa.CheckConstraint("source IN ('system', 'support')", name="source_valid"),
        sa.CheckConstraint("multiplier > 0", name="multiplier_positive"),
        sa.ForeignKeyConstraint(["venue_space_id"], ["venue_spaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["booking_id"], ["bookings.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["reversal_of_event_id"], ["venue_trust_events.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["decided_by_operator_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("ref", name="uq_venue_trust_events_ref"),
    )
    op.create_index(
        "ix_venue_trust_events_space_occurred",
        "venue_trust_events",
        ["venue_space_id", "occurred_at"],
    )
    op.create_index("ix_venue_trust_events_booking", "venue_trust_events", ["booking_id"])

    op.create_table(
        "venue_trust_accounts",
        sa.Column("venue_space_id", sa.Uuid(), nullable=False),
        sa.Column("score", sa.Float(), server_default=sa.text("70"), nullable=False),
        sa.Column("qualifying_events", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "computed_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "algorithm_version",
            sa.String(length=20),
            server_default=sa.text("'venue_trust_v1'"),
            nullable=False,
        ),
        sa.Column(
            "status",
            sa.String(length=30),
            server_default=sa.text("'insufficient_sample'"),
            nullable=False,
        ),
        sa.CheckConstraint("score BETWEEN 20 AND 100", name="score_range_valid"),
        sa.CheckConstraint("status IN ('active', 'insufficient_sample')", name="status_valid"),
        sa.CheckConstraint("qualifying_events >= 0", name="qualifying_events_non_negative"),
        sa.ForeignKeyConstraint(["venue_space_id"], ["venue_spaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("venue_space_id"),
    )


def downgrade() -> None:
    op.drop_table("venue_trust_accounts")
    op.drop_index("ix_venue_trust_events_booking", table_name="venue_trust_events")
    op.drop_index("ix_venue_trust_events_space_occurred", table_name="venue_trust_events")
    op.drop_table("venue_trust_events")
