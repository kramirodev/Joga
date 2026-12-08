"""fila: fechamento auditável + Outbox de analytics (PostHog)

Revision ID: f6b7c8d9e0a1
Revises: f4a5b6c7d8e9
Create Date: 2026-12-08 12:00:00.000000

Duas entregas do mapa de eventos aprovado em 08/12:

- ``queue_entries.closed_at`` + ``close_reason``: a transição para
  ``cancelled``/``expired`` passa a registrar o instante e o motivo
  (``user_leave``, ``replaced``, ``expired``). ``matched`` continua sem
  fechamento. Linhas ``expired`` legadas recebem motivo/instante inferíveis;
  linhas ``cancelled`` legadas ficam com motivo nulo porque ``updated_at`` não
  distingue saída do usuário de substituição de seleção.
- ``analytics_outbox``: evento de domínio escrito na mesma transação do fato,
  drenado depois para o PostHog por um worker separado. ``event_id`` é único
  (idempotência) e o backoff usa ``next_attempt_at``.

Migração aditiva e reversível.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "f6b7c8d9e0a1"
down_revision: str | Sequence[str] | None = "f4a5b6c7d8e9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CLOSE_REASON_CHECK = (
    "("
    "status IN ('waiting', 'matched')"
    " AND close_reason IS NULL AND closed_at IS NULL"
    ") OR ("
    "status IN ('cancelled', 'expired')"
    " AND ("
    "close_reason IS NULL"
    " OR ("
    "close_reason IN ('user_leave', 'replaced', 'expired')"
    " AND closed_at IS NOT NULL"
    ")"
    ")"
    ")"
)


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
    op.add_column(
        "queue_entries",
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "queue_entries",
        sa.Column("close_reason", sa.String(length=20), nullable=True),
    )
    # Backfill conservador: ``expired`` legado tem motivo inequívoco e
    # ``updated_at`` foi gravado na própria transição.
    op.execute(
        "UPDATE queue_entries "
        "SET close_reason = 'expired', closed_at = updated_at "
        "WHERE status = 'expired' AND close_reason IS NULL"
    )
    op.create_check_constraint(
        op.f("ck_queue_entries_close_reason_valid"),
        "queue_entries",
        CLOSE_REASON_CHECK,
    )
    op.create_index(
        "ix_queue_entries_closed_at",
        "queue_entries",
        ["closed_at"],
        postgresql_where=sa.text("closed_at IS NOT NULL"),
    )

    op.create_table(
        "analytics_outbox",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("event_id", sa.String(length=120), nullable=False),
        sa.Column("event_name", sa.String(length=60), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "properties",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempts", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("attempts >= 0", name=op.f("ck_analytics_outbox_attempts_non_negative")),
        sa.CheckConstraint(
            "event_name <> ''", name=op.f("ck_analytics_outbox_event_name_not_empty")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_analytics_outbox_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_analytics_outbox")),
        sa.UniqueConstraint("event_id", name=op.f("uq_analytics_outbox_event_id")),
    )
    op.create_index(
        "ix_analytics_outbox_pending",
        "analytics_outbox",
        ["processed_at", "next_attempt_at", "occurred_at", "id"],
    )
    op.create_index("ix_analytics_outbox_user_id", "analytics_outbox", ["user_id"])

    # Alinha com o endurecimento de e2f3a4b5c6d7: tabela nova também fica
    # inalcançável pela Data API e com RLS (sem FORCE; o owner segue escrevendo).
    op.execute("ALTER TABLE analytics_outbox ENABLE ROW LEVEL SECURITY")
    _revoke_from_api_roles("REVOKE ALL ON TABLE analytics_outbox FROM %I")


def downgrade() -> None:
    op.drop_index("ix_analytics_outbox_user_id", table_name="analytics_outbox")
    op.drop_index("ix_analytics_outbox_pending", table_name="analytics_outbox")
    op.drop_table("analytics_outbox")

    op.drop_index("ix_queue_entries_closed_at", table_name="queue_entries")
    op.drop_constraint(
        op.f("ck_queue_entries_close_reason_valid"),
        "queue_entries",
        type_="check",
    )
    op.drop_column("queue_entries", "close_reason")
    op.drop_column("queue_entries", "closed_at")
