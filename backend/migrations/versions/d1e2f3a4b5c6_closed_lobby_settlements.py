"""lobby fechado: rateio em tickets, prazo de pagamento e kick

Revision ID: d1e2f3a4b5c6
Revises: c0d1e2f3a4b5
Create Date: 2026-11-29 00:00:00.000000

Aditiva e reversível. ``closed_lobbies.payment_deadline`` guarda o prazo do
rateio fixado na escolha da quadra privada. ``closed_lobby_settlements`` é a
parte de cada participante no total de tickets da reserva, com no máximo uma
linha por lobby/jogador. Nenhum ticket é debitado pela migração.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d1e2f3a4b5c6"
down_revision: str | Sequence[str] | None = "c0d1e2f3a4b5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "closed_lobbies",
        sa.Column("payment_deadline", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "closed_lobby_settlements",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("lobby_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "required_tickets",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "paid_tickets",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "status",
            sa.String(length=10),
            nullable=False,
            server_default=sa.text("'PENDING'"),
        ),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "status IN ('PENDING', 'PAID', 'KICKED', 'WAIVED')",
            name=op.f("ck_closed_lobby_settlements_status_valid"),
        ),
        sa.CheckConstraint(
            "required_tickets >= 0",
            name=op.f("ck_closed_lobby_settlements_required_non_negative"),
        ),
        sa.CheckConstraint(
            "paid_tickets >= 0",
            name=op.f("ck_closed_lobby_settlements_paid_non_negative"),
        ),
        sa.CheckConstraint(
            "paid_tickets <= required_tickets",
            name=op.f("ck_closed_lobby_settlements_paid_within_required"),
        ),
        sa.ForeignKeyConstraint(
            ["lobby_id"],
            ["closed_lobbies.id"],
            name=op.f("fk_closed_lobby_settlements_lobby_id_closed_lobbies"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_closed_lobby_settlements_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_closed_lobby_settlements")),
        sa.UniqueConstraint(
            "lobby_id",
            "user_id",
            name=op.f("uq_closed_lobby_settlements_user"),
        ),
    )
    op.create_index(
        "ix_closed_lobby_settlements_lobby_status",
        "closed_lobby_settlements",
        ["lobby_id", "status"],
    )
    op.create_index(
        "ix_closed_lobby_settlements_user",
        "closed_lobby_settlements",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_closed_lobby_settlements_user", table_name="closed_lobby_settlements")
    op.drop_index(
        "ix_closed_lobby_settlements_lobby_status",
        table_name="closed_lobby_settlements",
    )
    op.drop_table("closed_lobby_settlements")
    op.drop_column("closed_lobbies", "payment_deadline")
