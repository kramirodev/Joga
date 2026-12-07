"""tickets: holds reversíveis antes do consumo do lobby fechado

Revision ID: f7a8b9c0d1e2
Revises: e6f7a8b9c0d1
Create Date: 2026-12-07 00:00:00.000000

Aditiva e reversível. O hold retira tickets de ``remaining`` sem gerar
consumo; no fechamento vira ``ticket_lot_consumptions`` e no cancelamento
devolve ao lote.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f7a8b9c0d1e2"
down_revision: str | Sequence[str] | None = "e6f7a8b9c0d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ticket_holds",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("lot_id", sa.Uuid(), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("ref_type", sa.String(length=40), nullable=False),
        sa.Column("ref_id", sa.Uuid(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=10),
            nullable=False,
            server_default=sa.text("'HELD'"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("released_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("amount > 0", name=op.f("ck_ticket_holds_amount_positive")),
        sa.CheckConstraint(
            "status IN ('HELD', 'CONSUMED', 'RELEASED')",
            name=op.f("ck_ticket_holds_status_valid"),
        ),
        sa.CheckConstraint(
            "status <> 'CONSUMED' OR consumed_at IS NOT NULL",
            name=op.f("ck_ticket_holds_consumed_has_timestamp"),
        ),
        sa.CheckConstraint(
            "status <> 'RELEASED' OR released_at IS NOT NULL",
            name=op.f("ck_ticket_holds_released_has_timestamp"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_ticket_holds_user_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["lot_id"],
            ["ticket_lots.id"],
            name="fk_ticket_holds_lot_id_ticket_lots",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_ticket_holds"),
        sa.UniqueConstraint(
            "lot_id",
            "ref_type",
            "ref_id",
            name="uq_ticket_holds_lot_ref",
        ),
    )
    op.create_index(
        "ix_ticket_holds_user_ref",
        "ticket_holds",
        ["user_id", "ref_type", "ref_id"],
    )
    op.create_index(
        "ix_ticket_holds_user_status",
        "ticket_holds",
        ["user_id", "status"],
    )


def downgrade() -> None:
    op.drop_index("ix_ticket_holds_user_status", table_name="ticket_holds")
    op.drop_index("ix_ticket_holds_user_ref", table_name="ticket_holds")
    op.drop_table("ticket_holds")
