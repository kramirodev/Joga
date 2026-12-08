"""taxa do PSP por cobrança (``payment_fees``)

Revision ID: a4d8e2f6b1c9
Revises: b7c8d9e0a1f2
Create Date: 2026-12-08 14:00:00.000000

Especificação de dados financeiros §2.1. Guarda o custo real do meio de
pagamento por cobrança aprovada: método, parcelas, tarifa em centavos e em
pontos-base, líquido recebido, data de liquidação e a confiança do número
(``psp_webhook``, ``calculated`` ou ``manual``).

Migração aditiva e reversível. Uma linha por ``purchase_payments`` e RLS
habilitada como nas demais tabelas financeiras.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a4d8e2f6b1c9"
down_revision: str | Sequence[str] | None = "b7c8d9e0a1f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FEE_METHODS = ("pix", "credit_card", "boleto")
FEE_SOURCES = ("psp_webhook", "calculated", "manual")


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


def upgrade() -> None:
    op.create_table(
        "payment_fees",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("payment_id", sa.Uuid(), nullable=False),
        sa.Column("method", sa.String(length=20), nullable=False),
        sa.Column(
            "installments",
            sa.SmallInteger(),
            server_default=sa.text("1"),
            nullable=False,
        ),
        sa.Column("psp_fee_cents", sa.Integer(), nullable=False),
        sa.Column("psp_fee_rate_bps", sa.Integer(), nullable=False),
        sa.Column("net_amount_cents", sa.Integer(), nullable=False),
        sa.Column("settlement_date", sa.Date(), nullable=True),
        sa.Column("fee_source", sa.String(length=20), nullable=False),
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
            f"method IN ({_in_clause(FEE_METHODS)})",
            name=op.f("ck_payment_fees_method_valid"),
        ),
        sa.CheckConstraint(
            "installments BETWEEN 1 AND 6",
            name=op.f("ck_payment_fees_installments_valid"),
        ),
        sa.CheckConstraint(
            "psp_fee_cents >= 0",
            name=op.f("ck_payment_fees_psp_fee_non_negative"),
        ),
        sa.CheckConstraint(
            "psp_fee_rate_bps BETWEEN 0 AND 10000",
            name=op.f("ck_payment_fees_psp_fee_rate_valid"),
        ),
        sa.CheckConstraint(
            "net_amount_cents >= 0",
            name=op.f("ck_payment_fees_net_amount_non_negative"),
        ),
        sa.CheckConstraint(
            f"fee_source IN ({_in_clause(FEE_SOURCES)})",
            name=op.f("ck_payment_fees_fee_source_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["purchase_payments.id"],
            name="fk_payment_fees_payment_id_purchase_payments",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_payment_fees"),
        sa.UniqueConstraint("payment_id", name="uq_payment_fees_payment_id"),
    )
    op.create_index(
        "ix_payment_fees_settlement_date",
        "payment_fees",
        ["settlement_date"],
    )
    op.create_index(
        "ix_payment_fees_fee_source_created",
        "payment_fees",
        ["fee_source", "created_at"],
    )
    op.execute("ALTER TABLE payment_fees ENABLE ROW LEVEL SECURITY")
    _revoke_from_api_roles("REVOKE ALL ON TABLE payment_fees FROM %I")


def downgrade() -> None:
    op.drop_index("ix_payment_fees_fee_source_created", table_name="payment_fees")
    op.drop_index("ix_payment_fees_settlement_date", table_name="payment_fees")
    op.drop_table("payment_fees")
