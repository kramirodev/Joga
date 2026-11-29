"""enquete de categoria do lobby fechado (ADR 0056, Fase 2A)

Revision ID: f0e1d2c3b4a5
Revises: c7d8e9f0a1b2
Create Date: 2026-11-29 00:00:00.000000

Aditiva e reversível. Não altera ``closed_lobbies``, ``closed_lobby_participants``,
matchmaking, reserva, tickets, catálogo ou rating.

- ``closed_lobby_polls`` guarda a rodada, a janela fixa de 10 minutos e o
  resultado congelado (quórum, contagem, decisão, quem executou);
- ``closed_lobby_poll_options`` é a cédula congelada da rodada: a pública
  gratuita e uma opção por faixa da tabela 2D com tickets por vaga;
- ``closed_lobby_poll_eligible`` é o retrato dos participantes ativos na
  abertura, denominador do quórum;
- ``closed_lobby_poll_votes`` guarda um voto por participante, substituível
  durante a janela.

O índice único parcial ``uq_closed_lobby_polls_active`` garante no banco uma
única rodada ``OPEN`` por lobby, além da checagem de aplicação.

Como toda tabela criada depois do endurecimento do schema ``public`` (ADR
0075), as quatro tabelas recebem ``ENABLE ROW LEVEL SECURITY`` sem ``FORCE``:
o papel dono do backend continua lendo e escrevendo, e a Data API não alcança
as linhas.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f0e1d2c3b4a5"
down_revision: str | Sequence[str] | None = "c7d8e9f0a1b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "closed_lobby_polls",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("lobby_id", sa.Uuid(), nullable=False),
        sa.Column("opened_by", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False, server_default="OPEN"),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("closes_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("executed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("executed_by", sa.Uuid(), nullable=True),
        sa.Column("participant_count", sa.SmallInteger(), nullable=False),
        sa.Column("category_eligible_count", sa.SmallInteger(), nullable=False),
        sa.Column("category_quorum", sa.SmallInteger(), nullable=False),
        sa.Column("who_decides_quorum", sa.SmallInteger(), nullable=False),
        sa.Column("category_votes", sa.Integer(), nullable=True),
        sa.Column("who_decides_votes", sa.Integer(), nullable=True),
        sa.Column("category_tally", sa.JSON(), nullable=True),
        sa.Column("who_decides_tally", sa.JSON(), nullable=True),
        sa.Column("decision", sa.String(length=20), nullable=True),
        sa.Column("winning_category", sa.String(length=40), nullable=True),
        sa.Column("winning_who_decides", sa.String(length=10), nullable=True),
        sa.Column("reason", sa.String(length=40), nullable=True),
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
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobby_polls"),
        sa.ForeignKeyConstraint(
            ["lobby_id"],
            ["closed_lobbies.id"],
            name="fk_closed_lobby_polls_lobby_id_closed_lobbies",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["opened_by"],
            ["users.id"],
            name="fk_closed_lobby_polls_opened_by_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["executed_by"],
            ["users.id"],
            name="fk_closed_lobby_polls_executed_by_users",
            ondelete="SET NULL",
        ),
        sa.CheckConstraint(
            "status IN ('OPEN', 'EXECUTED')",
            name="status_valid",
        ),
        sa.CheckConstraint(
            "closes_at > opened_at",
            name="window_order_valid",
        ),
        sa.CheckConstraint(
            "participant_count >= 0",
            name="participant_count_non_negative",
        ),
        sa.CheckConstraint(
            "category_eligible_count >= 0",
            name="category_eligible_count_non_negative",
        ),
        sa.CheckConstraint(
            "category_eligible_count <= participant_count",
            name="category_eligible_within_participants",
        ),
        sa.CheckConstraint(
            "category_quorum >= 1",
            name="category_quorum_positive",
        ),
        sa.CheckConstraint(
            "who_decides_quorum >= 1",
            name="who_decides_quorum_positive",
        ),
        sa.CheckConstraint(
            "decision IS NULL OR decision IN ('DECIDED', 'NO_QUORUM', 'NO_MAJORITY')",
            name="decision_valid",
        ),
        sa.CheckConstraint(
            "winning_who_decides IS NULL OR winning_who_decides IN ('SYSTEM', 'USERS')",
            name="winning_who_decides_valid",
        ),
        sa.CheckConstraint(
            "(status = 'OPEN' AND executed_at IS NULL) "
            "OR (status = 'EXECUTED' AND executed_at IS NOT NULL)",
            name="execution_consistent",
        ),
    )
    op.create_index(
        "uq_closed_lobby_polls_active",
        "closed_lobby_polls",
        ["lobby_id"],
        unique=True,
        postgresql_where=sa.text("status = 'OPEN'"),
        sqlite_where=sa.text("status = 'OPEN'"),
    )
    op.create_index(
        "ix_closed_lobby_polls_lobby_opened",
        "closed_lobby_polls",
        ["lobby_id", "opened_at"],
    )

    op.create_table(
        "closed_lobby_poll_options",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("poll_id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("label", sa.String(length=80), nullable=False),
        sa.Column("tickets_per_seat", sa.Integer(), nullable=False),
        sa.Column("pricing_band_id", sa.Uuid(), nullable=True),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobby_poll_options"),
        sa.ForeignKeyConstraint(
            ["poll_id"],
            ["closed_lobby_polls.id"],
            name="fk_closed_lobby_poll_options_poll_id_closed_lobby_polls",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["pricing_band_id"],
            ["pricing_bands.id"],
            name="fk_closed_lobby_poll_options_pricing_band_id_pricing_bands",
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint(
            "poll_id",
            "code",
            name="uq_closed_lobby_poll_options_code",
        ),
        sa.CheckConstraint(
            "tickets_per_seat >= 0",
            name="tickets_non_negative",
        ),
        sa.CheckConstraint(
            "(code = 'PUBLIC' AND tickets_per_seat = 0 AND pricing_band_id IS NULL) "
            "OR (code <> 'PUBLIC' AND tickets_per_seat > 0 "
            "AND pricing_band_id IS NOT NULL)",
            name="public_or_ticketed",
        ),
    )
    op.create_index(
        "ix_closed_lobby_poll_options_poll_position",
        "closed_lobby_poll_options",
        ["poll_id", "position"],
    )

    op.create_table(
        "closed_lobby_poll_eligible",
        sa.Column("poll_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("category_eligible", sa.Boolean(), nullable=False),
        sa.Column("who_decides_eligible", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.PrimaryKeyConstraint(
            "poll_id",
            "user_id",
            name="pk_closed_lobby_poll_eligible",
        ),
        sa.ForeignKeyConstraint(
            ["poll_id"],
            ["closed_lobby_polls.id"],
            name="fk_closed_lobby_poll_eligible_poll_id_closed_lobby_polls",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_closed_lobby_poll_eligible_user_id_users",
            ondelete="CASCADE",
        ),
    )

    op.create_table(
        "closed_lobby_poll_votes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("poll_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("category_code", sa.String(length=40), nullable=False),
        sa.Column("who_decides", sa.String(length=10), nullable=False),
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
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobby_poll_votes"),
        sa.ForeignKeyConstraint(
            ["poll_id"],
            ["closed_lobby_polls.id"],
            name="fk_closed_lobby_poll_votes_poll_id_closed_lobby_polls",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_closed_lobby_poll_votes_user_id_users",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "poll_id",
            "user_id",
            name="uq_closed_lobby_poll_votes_user",
        ),
        sa.CheckConstraint(
            "who_decides IN ('SYSTEM', 'USERS')",
            name="who_decides_valid",
        ),
        sa.CheckConstraint(
            "length(category_code) > 0",
            name="category_code_present",
        ),
    )

    for table in (
        "closed_lobby_polls",
        "closed_lobby_poll_options",
        "closed_lobby_poll_eligible",
        "closed_lobby_poll_votes",
    ):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("closed_lobby_poll_votes")
    op.drop_table("closed_lobby_poll_eligible")
    op.drop_index(
        "ix_closed_lobby_poll_options_poll_position",
        table_name="closed_lobby_poll_options",
    )
    op.drop_table("closed_lobby_poll_options")
    op.drop_index(
        "ix_closed_lobby_polls_lobby_opened",
        table_name="closed_lobby_polls",
    )
    op.drop_index(
        "uq_closed_lobby_polls_active",
        table_name="closed_lobby_polls",
    )
    op.drop_table("closed_lobby_polls")
