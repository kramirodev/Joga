"""catálogo v2 P1: checkout de cartão e reembolso auditável

Revision ID: e5b9c2f7d3a8
Revises: f4c8a1e6b2d7
Create Date: 2026-11-28 00:00:00.000000

Aditiva e reversível:
- ``purchase_payments.checkout_url`` guarda a URL hospedada do Checkout Pro,
  nunca dados de cartão;
- a constraint de ``kind`` passa a aceitar os dois produtos do catálogo v2;
- ``catalog_v2_refunds`` congela os valores do reembolso proporcional e a
  chave de idempotência por ``(kind, reference_id)``.

Nenhuma linha existente é reescrita e o piloto (``pass``/``ticket_pack``)
continua válido.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e5b9c2f7d3a8"
down_revision: str | Sequence[str] | None = "f4c8a1e6b2d7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KIND_CONSTRAINT = "ck_purchase_payments_kind_valid"
TERMS_CONTEXT_CONSTRAINT = "ck_terms_acceptances_context_valid"
OLD_KINDS = "kind IN ('ticket_pack', 'pass')"
NEW_KINDS = "kind IN ('ticket_pack', 'pass', 'catalog_v2_subscription', 'catalog_v2_season_pass')"
OLD_CONTEXTS = "context IN ('signup', 'credit_purchase', 'pass_purchase', 'booking_ceiling')"
NEW_CONTEXTS = (
    "context IN ('signup', 'credit_purchase', 'pass_purchase', "
    "'booking_ceiling', 'catalog_v2_purchase')"
)


def _kind_condition(kind_check: str) -> str:
    return f"ALTER TABLE purchase_payments ADD CONSTRAINT {KIND_CONSTRAINT} CHECK ({kind_check})"


def _drop_kind_constraint() -> None:
    op.execute(f"ALTER TABLE purchase_payments DROP CONSTRAINT {KIND_CONSTRAINT}")


def _terms_condition(context_check: str) -> str:
    return (
        "ALTER TABLE terms_acceptances ADD CONSTRAINT "
        f"{TERMS_CONTEXT_CONSTRAINT} CHECK ({context_check})"
    )


def _drop_terms_context_constraint() -> None:
    op.execute(f"ALTER TABLE terms_acceptances DROP CONSTRAINT {TERMS_CONTEXT_CONSTRAINT}")


def upgrade() -> None:
    op.add_column(
        "purchase_payments",
        sa.Column("checkout_url", sa.String(length=1000), nullable=True),
    )
    _drop_kind_constraint()
    op.execute(_kind_condition(NEW_KINDS))
    op.alter_column(
        "purchase_payments",
        "kind",
        existing_type=sa.String(length=20),
        type_=sa.String(length=24),
        existing_nullable=False,
    )
    op.alter_column(
        "ledger_transactions",
        "ref_type",
        existing_type=sa.String(length=20),
        type_=sa.String(length=40),
        existing_nullable=False,
    )
    _drop_terms_context_constraint()
    op.execute(_terms_condition(NEW_CONTEXTS))

    op.create_table(
        "catalog_v2_refunds",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("reference_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("gross_cents", sa.Integer(), nullable=False),
        sa.Column("fee_cents", sa.Integer(), nullable=False),
        sa.Column("deduction_cents", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("net_cents", sa.Integer(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=16),
            server_default=sa.text("'pending'"),
            nullable=False,
        ),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("provider_reference", sa.String(length=120), nullable=True),
        sa.Column("consent_ip_hash", sa.String(length=64), nullable=True),
        sa.Column(
            "requested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("kind IN ('subscription', 'season_pass')", name="kind_valid"),
        sa.CheckConstraint(
            "status IN ('pending', 'processed', 'failed')",
            name="status_valid",
        ),
        sa.CheckConstraint("gross_cents >= 0", name="gross_non_negative"),
        sa.CheckConstraint("fee_cents >= 0", name="fee_non_negative"),
        sa.CheckConstraint("deduction_cents >= 0", name="deduction_non_negative"),
        sa.CheckConstraint("net_cents >= 0", name="net_non_negative"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_catalog_v2_refunds_user_id",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("kind", "reference_id", name="uq_catalog_v2_refunds_reference"),
    )
    op.create_index(
        "ix_catalog_v2_refunds_user_created",
        "catalog_v2_refunds",
        ["user_id", "created_at"],
    )
    op.create_index(
        "ix_catalog_v2_refunds_status",
        "catalog_v2_refunds",
        ["status"],
    )


def downgrade() -> None:
    _drop_terms_context_constraint()
    op.execute(_terms_condition(OLD_CONTEXTS))
    op.alter_column(
        "ledger_transactions",
        "ref_type",
        existing_type=sa.String(length=40),
        type_=sa.String(length=20),
        existing_nullable=False,
    )
    op.alter_column(
        "purchase_payments",
        "kind",
        existing_type=sa.String(length=24),
        type_=sa.String(length=20),
        existing_nullable=False,
    )
    op.drop_index("ix_catalog_v2_refunds_status", table_name="catalog_v2_refunds")
    op.drop_index("ix_catalog_v2_refunds_user_created", table_name="catalog_v2_refunds")
    op.drop_table("catalog_v2_refunds")

    _drop_kind_constraint()
    op.execute(_kind_condition(OLD_KINDS))
    op.drop_column("purchase_payments", "checkout_url")
