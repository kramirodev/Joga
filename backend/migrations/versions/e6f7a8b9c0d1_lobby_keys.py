"""Chaves de Lobby: direito, reserva, consumo e trilha de passe

Revision ID: e6f7a8b9c0d1
Revises: d5e6f7a8b9c0
Create Date: 2026-12-07 00:00:00.000000

Aditiva e reversível. ``lobby_keys`` guarda o direito pessoal e
``lobby_key_events`` é o extrato append-only (trigger bloqueia UPDATE/DELETE).
``season_track_levels.lobby_keys`` habilita a concessão pelo passe nos níveis
12, 20 e 28; o backfill preserva o reward normal dos demais níveis.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e6f7a8b9c0d1"
down_revision: str | Sequence[str] | None = "d5e6f7a8b9c0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APPEND_ONLY_TRIGGER = """
CREATE OR REPLACE FUNCTION joga_lobby_key_events_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'lobby_key_events are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lobby_key_events_append_only
BEFORE UPDATE OR DELETE ON lobby_key_events
FOR EACH ROW EXECUTE FUNCTION joga_lobby_key_events_append_only()
"""


def upgrade() -> None:
    op.create_table(
        "lobby_keys",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column(
            "status",
            sa.String(length=10),
            nullable=False,
            server_default=sa.text("'AVAILABLE'"),
        ),
        sa.Column("season_id", sa.Uuid(), nullable=True),
        sa.Column("source_ref", sa.String(length=120), nullable=True),
        sa.Column("held_lobby_id", sa.Uuid(), nullable=True),
        sa.Column(
            "granted_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "source IN ('pass', 'referral', 'admin')",
            name=op.f("ck_lobby_keys_source_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('AVAILABLE', 'HELD', 'CONSUMED', 'EXPIRED')",
            name=op.f("ck_lobby_keys_status_valid"),
        ),
        sa.CheckConstraint(
            "status <> 'HELD' OR held_lobby_id IS NOT NULL",
            name=op.f("ck_lobby_keys_held_has_lobby"),
        ),
        sa.CheckConstraint(
            "status <> 'CONSUMED' OR consumed_at IS NOT NULL",
            name=op.f("ck_lobby_keys_consumed_has_timestamp"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_lobby_keys_user_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["season_id"],
            ["seasons.id"],
            name="fk_lobby_keys_season_id_seasons",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["held_lobby_id"],
            ["closed_lobbies.id"],
            name="fk_lobby_keys_held_lobby_id_closed_lobbies",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_lobby_keys"),
    )
    op.create_index("ix_lobby_keys_user_id", "lobby_keys", ["user_id"])
    op.create_index("ix_lobby_keys_user_status", "lobby_keys", ["user_id", "status"])
    op.create_index("ix_lobby_keys_user_expires", "lobby_keys", ["user_id", "expires_at"])
    op.create_index("ix_lobby_keys_held_lobby", "lobby_keys", ["held_lobby_id"])

    op.create_table(
        "lobby_key_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("key_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("lobby_id", sa.Uuid(), nullable=True),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),
        sa.Column(
            "metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "kind IN ('granted', 'held', 'consumed', 'released', 'expired')",
            name=op.f("ck_lobby_key_events_kind_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["key_id"],
            ["lobby_keys.id"],
            name="fk_lobby_key_events_key_id_lobby_keys",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["lobby_id"],
            ["closed_lobbies.id"],
            name="fk_lobby_key_events_lobby_id_closed_lobbies",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["actor_user_id"],
            ["users.id"],
            name="fk_lobby_key_events_actor_user_id_users",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_lobby_key_events"),
    )
    op.create_index(
        "ix_lobby_key_events_key_created",
        "lobby_key_events",
        ["key_id", "created_at"],
    )
    op.create_index("ix_lobby_key_events_lobby", "lobby_key_events", ["lobby_id"])

    if op.get_bind().dialect.name == "postgresql":
        op.execute(APPEND_ONLY_TRIGGER)

    op.add_column(
        "season_track_levels",
        sa.Column(
            "lobby_keys",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.create_check_constraint(
        op.f("ck_season_track_levels_lobby_keys_non_negative"),
        "season_track_levels",
        "lobby_keys >= 0",
    )
    op.execute("UPDATE season_track_levels SET lobby_keys = 1 WHERE level IN (12, 20, 28)")


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_season_track_levels_lobby_keys_non_negative"),
        "season_track_levels",
        type_="check",
    )
    op.drop_column("season_track_levels", "lobby_keys")

    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP TRIGGER IF EXISTS trg_lobby_key_events_append_only ON lobby_key_events")
        op.execute("DROP FUNCTION IF EXISTS joga_lobby_key_events_append_only()")

    op.drop_index("ix_lobby_key_events_lobby", table_name="lobby_key_events")
    op.drop_index("ix_lobby_key_events_key_created", table_name="lobby_key_events")
    op.drop_table("lobby_key_events")

    op.drop_index("ix_lobby_keys_held_lobby", table_name="lobby_keys")
    op.drop_index("ix_lobby_keys_user_expires", table_name="lobby_keys")
    op.drop_index("ix_lobby_keys_user_status", table_name="lobby_keys")
    op.drop_index("ix_lobby_keys_user_id", table_name="lobby_keys")
    op.drop_table("lobby_keys")
