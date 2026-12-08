"""chargebacks do cartão (``chargebacks``)

Revision ID: d1e3f5a7b9c2
Revises: a4d8e2f6b1c9
Create Date: 2026-12-08 16:00:00.000000

Especificação de dados financeiros §2.6. Cria a tabela de contestação de
cartão separada de ``financial_disputes`` (disputa do fornecedor), com um caso
por ``provider_case_id`` do PSP. Também amplia o vocabulário de
``finance_events`` com ``chargeback.won`` e ``chargeback.lost``.

Migração aditiva. Não toca ledger, receita ou saldo: o valor do chargeback é
registrado para o critério de receita líquida, mas compensação contábil exige
decisão registrada. RLS habilitada como nas demais tabelas financeiras.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d1e3f5a7b9c2"
down_revision: str | Sequence[str] | None = "a4d8e2f6b1c9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CHARGEBACK_STATUSES = ("OPEN", "WON", "LOST", "CLOSED")

OLD_EVENT_TYPES = (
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

NEW_EVENT_TYPES = (
    "payment.created",
    "payment.approved",
    "payment.failed",
    "payment.refunded",
    "chargeback.opened",
    "chargeback.decided",
    "chargeback.won",
    "chargeback.lost",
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


def _in_clause(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{value}'" for value in values)


def _revoke_from_api_roles(statement: str) -> None:
    """Revoga de ``anon``/``authenticated`` quando esses papéis existirem."""

    op.execute(
        f"""
        DO $$
        DECLARE role_name text;
        BEGIN
            FOREACH role_name IN ARRAY ARRAY['anon'::text, 'authenticated'::text] LOOP
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
                    EXECUTE format('{statement}', role_name);
                END IF;
            END LOOP;
        END $$;
        """
    )


def _replace_event_type_constraint(event_types: tuple[str, ...]) -> None:
    op.drop_constraint(
        "ck_finance_events_event_type_valid",
        "finance_events",
        type_="check",
    )
    op.create_check_constraint(
        "ck_finance_events_event_type_valid",
        "finance_events",
        f"event_type IN ({_in_clause(event_types)})",
    )


def upgrade() -> None:
    op.create_table(
        "chargebacks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("payment_id", sa.Uuid(), nullable=False),
        sa.Column("provider_case_id", sa.String(length=120), nullable=False),
        sa.Column(
            "status",
            sa.String(length=16),
            server_default="OPEN",
            nullable=False,
        ),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=True),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "raw",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            f"status IN ({_in_clause(CHARGEBACK_STATUSES)})",
            name=op.f("ck_chargebacks_status_valid"),
        ),
        sa.CheckConstraint(
            "amount_cents >= 0",
            name=op.f("ck_chargebacks_amount_non_negative"),
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["purchase_payments.id"],
            name="fk_chargebacks_payment_id_purchase_payments",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_chargebacks"),
        sa.UniqueConstraint(
            "provider_case_id",
            name="uq_chargebacks_provider_case_id",
        ),
    )
    op.create_index(
        "ix_chargebacks_payment_opened",
        "chargebacks",
        ["payment_id", "opened_at"],
    )
    op.create_index(
        "ix_chargebacks_status_opened",
        "chargebacks",
        ["status", "opened_at"],
    )
    op.execute("ALTER TABLE chargebacks ENABLE ROW LEVEL SECURITY")
    _revoke_from_api_roles("REVOKE ALL ON TABLE chargebacks FROM %I")

    _replace_event_type_constraint(NEW_EVENT_TYPES)


def downgrade() -> None:
    _replace_event_type_constraint(OLD_EVENT_TYPES)
    op.drop_index("ix_chargebacks_status_opened", table_name="chargebacks")
    op.drop_index("ix_chargebacks_payment_opened", table_name="chargebacks")
    op.drop_table("chargebacks")
