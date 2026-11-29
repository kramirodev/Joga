"""eventos financeiros append-only

Revision ID: fa1e2d3c4b5a
Revises: c7d8e9f0a1b2
Create Date: 2026-11-29 09:00:00.000000

Cria ``finance_events`` (especificação de dados financeiros §3): extrato
analítico append-only, sem PII, com idempotência por ``dedupe_key`` e RLS
habilitada como nas demais tabelas novas.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "fa1e2d3c4b5a"
down_revision: str | Sequence[str] | None = "f0e1d2c3b4a5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EVENT_TYPES = (
    "payment.created",
    "payment.approved",
    "payment.failed",
    "payment.refunded",
    "chargeback.opened",
    "chargeback.decided",
    "ticket_lot.issued",
    "ticket.consumed",
    "pass.subscribed",
    "pass.renewed",
    "pass.canceled",
    "pass.refunded",
    "claim.granted",
    "xp.capped",
    "venue.released",
    "season.closed",
)
EVENT_SOURCES = ("api", "webhook", "worker", "admin")


def _in_clause(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{value}'" for value in values)


def upgrade() -> None:
    op.create_table(
        "finance_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("ref_type", sa.String(length=24), nullable=True),
        sa.Column("ref_id", sa.Uuid(), nullable=True),
        sa.Column("amount_cents", sa.BigInteger(), nullable=True),
        sa.Column(
            "currency",
            sa.String(length=3),
            server_default=sa.text("'BRL'"),
            nullable=False,
        ),
        sa.Column(
            "metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "source",
            sa.String(length=16),
            server_default=sa.text("'api'"),
            nullable=False,
        ),
        sa.Column("dedupe_key", sa.String(length=120), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            f"event_type IN ({_in_clause(EVENT_TYPES)})",
            name="ck_finance_events_event_type_valid",
        ),
        sa.CheckConstraint(
            f"source IN ({_in_clause(EVENT_SOURCES)})",
            name="ck_finance_events_source_valid",
        ),
        sa.CheckConstraint(
            "amount_cents IS NULL OR amount_cents >= 0",
            name="ck_finance_events_amount_non_negative",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_finance_events_type_dedupe",
        "finance_events",
        ["event_type", "dedupe_key"],
        unique=True,
        postgresql_where=sa.text("dedupe_key IS NOT NULL"),
    )
    op.create_index(
        "ix_finance_events_type_occurred",
        "finance_events",
        ["event_type", "occurred_at"],
    )
    op.create_index("ix_finance_events_occurred", "finance_events", ["occurred_at"])
    op.create_index(
        "ix_finance_events_user_occurred",
        "finance_events",
        ["user_id", "occurred_at"],
    )
    op.create_index(
        "ix_finance_events_ref",
        "finance_events",
        ["ref_type", "ref_id", "occurred_at"],
    )
    op.execute("ALTER TABLE finance_events ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_finance_events_ref", table_name="finance_events")
    op.drop_index("ix_finance_events_user_occurred", table_name="finance_events")
    op.drop_index("ix_finance_events_occurred", table_name="finance_events")
    op.drop_index("ix_finance_events_type_occurred", table_name="finance_events")
    op.drop_index("uq_finance_events_type_dedupe", table_name="finance_events")
    op.drop_table("finance_events")
