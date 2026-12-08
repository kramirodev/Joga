"""indicação por código: referral_codes e referral_invites

Revision ID: b7c8d9e0a1f2
Revises: f6b7c8d9e0a1
Create Date: 2026-12-08 13:00:00.000000

Contrato ``docs/product/INDICACAO_POR_CODIGO.md`` (rev. 2, 08/12/2026):

- ``referral_codes``: um código ativo por conta, validade de 30 dias e
  rotação preguiçosa (``revoked_at``).
- ``referral_invites``: um convite por convidado na vida, estados
  ``PENDING|QUALIFIED|REJECTED|EXPIRED``, janela de 90 dias e evidência da
  primeira partida realizada (``qualified_match_id``/``qualified_at``).
- ``lobby_keys(source_ref)`` único no escopo ``source='referral'`` para uma
  chave por convite e lado.

Migração aditiva e reversível. Sem telefone, nome, tag, e-mail ou IP.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b7c8d9e0a1f2"
down_revision: str | Sequence[str] | None = "f6b7c8d9e0a1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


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
        "referral_codes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=8), nullable=False),
        sa.Column("owner_installation_hash", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "expires_at > created_at",
            name=op.f("ck_referral_codes_expiry_after_creation"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_referral_codes_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_referral_codes")),
        sa.UniqueConstraint("code", name=op.f("uq_referral_codes_code")),
    )
    op.create_index("ix_referral_codes_user_id", "referral_codes", ["user_id"])
    op.create_index(
        "uq_referral_codes_active_user",
        "referral_codes",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )

    op.create_table(
        "referral_invites",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code_id", sa.Uuid(), nullable=False),
        sa.Column("referrer_user_id", sa.Uuid(), nullable=False),
        sa.Column("invitee_user_id", sa.Uuid(), nullable=False),
        sa.Column("invitee_installation_hash", sa.String(length=64), nullable=True),
        sa.Column(
            "status",
            sa.String(length=10),
            server_default=sa.text("'PENDING'"),
            nullable=False,
        ),
        sa.Column("reason_code", sa.String(length=32), nullable=True),
        sa.Column("season_id", sa.Uuid(), nullable=True),
        sa.Column("qualified_match_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("qualified_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "referrer_user_id <> invitee_user_id",
            name=op.f("ck_referral_invites_referrer_is_not_invitee"),
        ),
        sa.CheckConstraint(
            "status IN ('PENDING', 'QUALIFIED', 'REJECTED', 'EXPIRED')",
            name=op.f("ck_referral_invites_status_valid"),
        ),
        sa.CheckConstraint(
            "reason_code IS NULL OR reason_code IN ('referral_self', 'referral_limit')",
            name=op.f("ck_referral_invites_reason_code_valid"),
        ),
        sa.CheckConstraint(
            "(status = 'REJECTED') = (reason_code IS NOT NULL)",
            name=op.f("ck_referral_invites_rejected_has_reason"),
        ),
        sa.CheckConstraint(
            "status <> 'QUALIFIED' OR "
            "(qualified_at IS NOT NULL AND qualified_match_id IS NOT NULL)",
            name=op.f("ck_referral_invites_qualified_has_evidence"),
        ),
        sa.CheckConstraint(
            "expires_at > created_at",
            name=op.f("ck_referral_invites_expiry_after_creation"),
        ),
        sa.ForeignKeyConstraint(
            ["code_id"],
            ["referral_codes.id"],
            name=op.f("fk_referral_invites_code_id_referral_codes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["invitee_user_id"],
            ["users.id"],
            name=op.f("fk_referral_invites_invitee_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["qualified_match_id"],
            ["matches.id"],
            name=op.f("fk_referral_invites_qualified_match_id_matches"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["referrer_user_id"],
            ["users.id"],
            name=op.f("fk_referral_invites_referrer_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["season_id"],
            ["seasons.id"],
            name=op.f("fk_referral_invites_season_id_seasons"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_referral_invites")),
        sa.UniqueConstraint(
            "invitee_user_id",
            name=op.f("uq_referral_invites_invitee_user_id"),
        ),
    )
    op.create_index(
        "ix_referral_invites_referrer_status_qualified",
        "referral_invites",
        ["referrer_user_id", "status", "qualified_at"],
    )
    op.create_index(
        "ix_referral_invites_installation_qualified",
        "referral_invites",
        ["invitee_installation_hash", "qualified_at"],
    )

    op.create_index(
        "uq_lobby_keys_referral_source_ref",
        "lobby_keys",
        ["source_ref"],
        unique=True,
        postgresql_where=sa.text("source = 'referral'"),
    )

    for table in ("referral_codes", "referral_invites"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        _revoke_from_api_roles(f"REVOKE ALL ON TABLE {table} FROM %I")


def downgrade() -> None:
    op.drop_index("uq_lobby_keys_referral_source_ref", table_name="lobby_keys")
    op.drop_index(
        "ix_referral_invites_installation_qualified",
        table_name="referral_invites",
    )
    op.drop_index(
        "ix_referral_invites_referrer_status_qualified",
        table_name="referral_invites",
    )
    op.drop_table("referral_invites")
    op.drop_index("uq_referral_codes_active_user", table_name="referral_codes")
    op.drop_index("ix_referral_codes_user_id", table_name="referral_codes")
    op.drop_table("referral_codes")
