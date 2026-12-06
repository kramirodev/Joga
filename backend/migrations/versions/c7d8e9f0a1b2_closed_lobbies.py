"""lobby fechado: dono, quadra, divisão e participantes

Revision ID: c7d8e9f0a1b2
Revises: e5b9c2f7d3a8
Create Date: 2026-11-29 00:00:00.000000

Aditiva e reversível. Não altera ``lobbies``, ``lobby_participants``,
``lobby_messages``, matchmaking, reserva pública, tickets ou catálogo.

- ``closed_lobbies`` guarda o lobby criado pelo dono, sempre casual;
- ``closed_lobby_participants`` replica a estrutura de participação do
  matchmaking (``lobby_id``, ``user_id``, ``team``, ``level``) para permitir
  chat/reserva numa fase seguinte sem remodelar o domínio.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c7d8e9f0a1b2"
down_revision: str | Sequence[str] | None = "e5b9c2f7d3a8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "closed_lobbies",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("format_id", sa.Uuid(), nullable=False),
        sa.Column("format_version", sa.Integer(), nullable=False),
        sa.Column("court_type", sa.String(length=10), nullable=False),
        sa.Column(
            "payment_split",
            sa.String(length=10),
            nullable=False,
            server_default="OWNER_100",
        ),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="OPEN"),
        sa.Column("level", sa.String(length=20), nullable=False),
        sa.Column("scheduled_start_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("scheduled_end_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("min_players", sa.SmallInteger(), nullable=False, server_default="2"),
        sa.Column("max_players", sa.SmallInteger(), nullable=False),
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
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobbies"),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["users.id"],
            name="fk_closed_lobbies_owner_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["format_id"],
            ["sport_formats.id"],
            name="fk_closed_lobbies_format_id_sport_formats",
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint(
            "court_type IN ('PUBLIC', 'PRIVATE')",
            name="ck_closed_lobbies_court_type_valid",
        ),
        sa.CheckConstraint(
            "payment_split IN ('OWNER_100', 'OWNER_50', 'ALL')",
            name="ck_closed_lobbies_payment_split_valid",
        ),
        sa.CheckConstraint(
            "status IN ('OPEN', 'FULL', 'COURT_PENDING', 'CONFIRMED', 'CANCELLED')",
            name="ck_closed_lobbies_status_valid",
        ),
        sa.CheckConstraint(
            "level IN ('beginner', 'intermediate', 'advanced')",
            name="ck_closed_lobbies_level_valid",
        ),
        sa.CheckConstraint(
            "scheduled_end_at > scheduled_start_at",
            name="ck_closed_lobbies_time_order_valid",
        ),
        sa.CheckConstraint(
            "duration_minutes > 0",
            name="ck_closed_lobbies_duration_positive",
        ),
        sa.CheckConstraint("min_players >= 2", name="ck_closed_lobbies_min_players_valid"),
        sa.CheckConstraint(
            "max_players >= min_players",
            name="ck_closed_lobbies_max_players_valid",
        ),
        sa.CheckConstraint("max_players <= 40", name="ck_closed_lobbies_max_players_ceiling"),
        sa.CheckConstraint("max_players % 2 = 0", name="ck_closed_lobbies_max_players_even"),
    )
    op.create_index(
        "ix_closed_lobbies_status_start",
        "closed_lobbies",
        ["status", "scheduled_start_at"],
    )
    op.create_index(
        "ix_closed_lobbies_format_status",
        "closed_lobbies",
        ["format_id", "status"],
    )
    op.create_index("ix_closed_lobbies_owner", "closed_lobbies", ["owner_id"])
    op.create_index(
        "ix_closed_lobbies_court_level",
        "closed_lobbies",
        ["court_type", "level"],
    )

    op.create_table(
        "closed_lobby_participants",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("lobby_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("team", sa.SmallInteger(), nullable=False),
        sa.Column("level", sa.String(length=20), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.PrimaryKeyConstraint("id", name="pk_closed_lobby_participants"),
        sa.ForeignKeyConstraint(
            ["lobby_id"],
            ["closed_lobbies.id"],
            name="fk_closed_lobby_participants_lobby_id_closed_lobbies",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_closed_lobby_participants_user_id_users",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("team IN (1, 2)", name="ck_closed_lobby_participants_team_valid"),
        sa.CheckConstraint(
            "level IN ('beginner', 'intermediate', 'advanced')",
            name="ck_closed_lobby_participants_level_valid",
        ),
        sa.UniqueConstraint(
            "lobby_id",
            "user_id",
            name="uq_closed_lobby_participants_user",
        ),
    )
    op.create_index(
        "ix_closed_lobby_participants_lobby_team",
        "closed_lobby_participants",
        ["lobby_id", "team"],
    )
    op.create_index(
        "ix_closed_lobby_participants_user",
        "closed_lobby_participants",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_closed_lobby_participants_user", table_name="closed_lobby_participants")
    op.drop_index(
        "ix_closed_lobby_participants_lobby_team",
        table_name="closed_lobby_participants",
    )
    op.drop_table("closed_lobby_participants")
    op.drop_index("ix_closed_lobbies_court_level", table_name="closed_lobbies")
    op.drop_index("ix_closed_lobbies_owner", table_name="closed_lobbies")
    op.drop_index("ix_closed_lobbies_format_status", table_name="closed_lobbies")
    op.drop_index("ix_closed_lobbies_status_start", table_name="closed_lobbies")
    op.drop_table("closed_lobbies")
