"""lobby fechado: entrada pela fila casual e pedidos de entrada

Revision ID: b3c4d5e6f7a8
Revises: f3a4b5c6d7e8
Create Date: 2026-12-06 00:00:00.000000

Aditiva e reversível. Não altera o consumo de tickets do rateio (2B2) nem o
substituto do matchmaking.

- ``closed_lobbies.queue_join_mode`` define se o lobby fica fora da fila
  (``CLOSED``, padrão), encaixa direto (``AUTO``) ou só aceita pedido
  (``APPROVAL``);
- ``closed_lobby_join_requests`` guarda o pedido do jogador e a decisão do dono;
- ``queue_entries.closed_lobby_id`` registra a entrada da fila casual encaixada
  em um lobby fechado ``AUTO``, sem criar um ``lobbies`` de matchmaking.

Como toda tabela nova (ADR 0075), ``closed_lobby_join_requests`` recebe
``ENABLE ROW LEVEL SECURITY`` sem ``FORCE``.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b3c4d5e6f7a8"
down_revision: str | Sequence[str] | None = "f3a4b5c6d7e8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "closed_lobbies",
        sa.Column(
            "queue_join_mode",
            sa.String(length=10),
            nullable=False,
            server_default="CLOSED",
        ),
    )
    op.create_check_constraint(
        op.f("ck_closed_lobbies_queue_join_mode_valid"),
        "closed_lobbies",
        "queue_join_mode IN ('CLOSED', 'AUTO', 'APPROVAL')",
    )
    op.create_index(
        "ix_closed_lobbies_queue_mode",
        "closed_lobbies",
        ["queue_join_mode", "status", "scheduled_start_at"],
    )

    op.add_column(
        "queue_entries",
        sa.Column("closed_lobby_id", sa.Uuid(), nullable=True),
    )
    op.create_foreign_key(
        "fk_queue_entries_closed_lobby_id_closed_lobbies",
        "queue_entries",
        "closed_lobbies",
        ["closed_lobby_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_queue_entries_closed_lobby_id",
        "queue_entries",
        ["closed_lobby_id"],
    )

    op.create_table(
        "closed_lobby_join_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("lobby_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=10),
            nullable=False,
            server_default="PENDING",
        ),
        sa.Column("decided_by", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobby_join_requests"),
        sa.ForeignKeyConstraint(
            ["lobby_id"],
            ["closed_lobbies.id"],
            name="fk_closed_lobby_join_requests_lobby_id_closed_lobbies",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_closed_lobby_join_requests_user_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["decided_by"],
            ["users.id"],
            name="fk_closed_lobby_join_requests_decided_by_users",
            ondelete="SET NULL",
        ),
        sa.CheckConstraint(
            "status IN ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED')",
            name=op.f("ck_closed_lobby_join_requests_status_valid"),
        ),
    )
    op.create_index(
        "uq_closed_lobby_join_requests_pending",
        "closed_lobby_join_requests",
        ["lobby_id", "user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'PENDING'"),
    )
    op.create_index(
        "ix_closed_lobby_join_requests_lobby_status",
        "closed_lobby_join_requests",
        ["lobby_id", "status"],
    )
    op.create_index(
        "ix_closed_lobby_join_requests_user",
        "closed_lobby_join_requests",
        ["user_id"],
    )

    op.execute("ALTER TABLE closed_lobby_join_requests ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index(
        "ix_closed_lobby_join_requests_user",
        table_name="closed_lobby_join_requests",
    )
    op.drop_index(
        "ix_closed_lobby_join_requests_lobby_status",
        table_name="closed_lobby_join_requests",
    )
    op.drop_index(
        "uq_closed_lobby_join_requests_pending",
        table_name="closed_lobby_join_requests",
    )
    op.drop_table("closed_lobby_join_requests")

    op.drop_index("ix_queue_entries_closed_lobby_id", table_name="queue_entries")
    op.drop_constraint(
        "fk_queue_entries_closed_lobby_id_closed_lobbies",
        "queue_entries",
        type_="foreignkey",
    )
    op.drop_column("queue_entries", "closed_lobby_id")

    op.drop_index("ix_closed_lobbies_queue_mode", table_name="closed_lobbies")
    op.drop_constraint(
        op.f("ck_closed_lobbies_queue_join_mode_valid"),
        "closed_lobbies",
        type_="check",
    )
    op.drop_column("closed_lobbies", "queue_join_mode")
