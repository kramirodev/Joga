"""cota solidária em lobby fechado (ADR 0083)

Revision ID: d2e3f4a5b6c7
Revises: b0c1d2e3f4a5
Create Date: 2026-12-07 00:00:00.000000

Aditiva e reversível. Guarda a oferta percentual de cada participante, o
valor efetivo depois do cap e o vínculo com o hold de tickets. Não altera o
rateio 2B2 existente: sem oferta, as tabelas e o settle continuam iguais.

A cadeia é linear a partir de ``b0c1d2e3f4a5``; ``3b25be23dfba`` já é
ancestral dele, então não entra como segundo pai.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d2e3f4a5b6c7"
down_revision: str | Sequence[str] | None = "b0c1d2e3f4a5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "closed_lobby_share_offers",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("lobby_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("requested_percent", sa.SmallInteger(), nullable=False),
        sa.Column(
            "effective_percent",
            sa.SmallInteger(),
            nullable=False,
            server_default="0",
        ),
        sa.Column(
            "effective_tickets",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
        sa.Column(
            "held_tickets",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
        sa.Column("hold_ref_id", sa.Uuid(), nullable=True),
        sa.Column(
            "status",
            sa.String(length=10),
            nullable=False,
            server_default="ACTIVE",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("withdrawn_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('ACTIVE', 'WITHDRAWN', 'VOIDED')",
            name=op.f("ck_closed_lobby_share_offers_status_valid"),
        ),
        sa.CheckConstraint(
            "requested_percent > 0 AND requested_percent <= 100",
            name=op.f("ck_closed_lobby_share_offers_requested_percent_valid"),
        ),
        sa.CheckConstraint(
            "requested_percent % 5 = 0",
            name=op.f("ck_closed_lobby_share_offers_requested_step_valid"),
        ),
        sa.CheckConstraint(
            "effective_percent >= 0 AND effective_percent <= 100",
            name=op.f("ck_closed_lobby_share_offers_effective_percent_valid"),
        ),
        sa.CheckConstraint(
            "effective_tickets >= 0",
            name=op.f("ck_closed_lobby_share_offers_effective_non_negative"),
        ),
        sa.CheckConstraint(
            "held_tickets >= 0",
            name=op.f("ck_closed_lobby_share_offers_held_non_negative"),
        ),
        sa.CheckConstraint(
            "status <> 'WITHDRAWN' OR withdrawn_at IS NOT NULL",
            name=op.f("ck_closed_lobby_share_offers_withdrawn_has_timestamp"),
        ),
        sa.CheckConstraint(
            "status <> 'VOIDED' OR voided_at IS NOT NULL",
            name=op.f("ck_closed_lobby_share_offers_voided_has_timestamp"),
        ),
        sa.ForeignKeyConstraint(
            ["lobby_id"],
            ["closed_lobbies.id"],
            name="fk_closed_lobby_share_offers_lobby_id_closed_lobbies",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_closed_lobby_share_offers_user_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobby_share_offers"),
    )
    op.create_index(
        "ix_closed_lobby_share_offers_lobby_status",
        "closed_lobby_share_offers",
        ["lobby_id", "status"],
    )
    op.create_index(
        "ix_closed_lobby_share_offers_user",
        "closed_lobby_share_offers",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_closed_lobby_share_offers_user",
        table_name="closed_lobby_share_offers",
    )
    op.drop_index(
        "ix_closed_lobby_share_offers_lobby_status",
        table_name="closed_lobby_share_offers",
    )
    op.drop_table("closed_lobby_share_offers")
