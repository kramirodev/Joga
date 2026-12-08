"""chat 1:1 entre amigos (``friend_chats`` e ``friend_chat_messages``)

Revision ID: f1e2d3c4b5a6
Revises: a4d8e2f6b1c9
Create Date: 2026-12-08 18:00:00.000000

Migração aditiva e reversível. A conversa é identificada pelo par canônico de
usuários (``user_low_id < user_high_id``), com um único registro por amizade. A
marca de leitura fica na própria conversa, uma coluna por participante, e as
mensagens são append-only com remoção lógica opcional via ``deleted_at``. Não há
PII além do texto da mensagem.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f1e2d3c4b5a6"
down_revision: str | Sequence[str] | None = "a4d8e2f6b1c9"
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
        "friend_chats",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_low_id", sa.Uuid(), nullable=False),
        sa.Column("user_high_id", sa.Uuid(), nullable=False),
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
        sa.Column("last_read_low_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_read_high_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("user_low_id <> user_high_id", name="distinct_users"),
        sa.ForeignKeyConstraint(
            ["user_high_id"],
            ["users.id"],
            name="fk_friend_chats_user_high_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_low_id"],
            ["users.id"],
            name="fk_friend_chats_user_low_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_friend_chats"),
        sa.UniqueConstraint("user_low_id", "user_high_id", name="uq_friend_chat_pair"),
    )
    op.create_index(
        "ix_friend_chat_low_updated",
        "friend_chats",
        ["user_low_id", "updated_at"],
    )
    op.create_index(
        "ix_friend_chat_high_updated",
        "friend_chats",
        ["user_high_id", "updated_at"],
    )

    op.create_table(
        "friend_chat_messages",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("chat_id", sa.Uuid(), nullable=False),
        sa.Column("sender_id", sa.Uuid(), nullable=False),
        sa.Column("body", sa.String(length=2000), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("length(body) BETWEEN 1 AND 2000", name="body_length_valid"),
        sa.ForeignKeyConstraint(
            ["chat_id"],
            ["friend_chats.id"],
            name="fk_friend_chat_messages_chat_id_friend_chats",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["sender_id"],
            ["users.id"],
            name="fk_friend_chat_messages_sender_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_friend_chat_messages"),
    )
    op.create_index(
        "ix_friend_chat_message_chat_created",
        "friend_chat_messages",
        ["chat_id", "created_at", "id"],
    )
    # Tabelas criadas depois do endurecimento do schema público precisam da
    # mesma proteção das demais: RLS sem FORCE e sem grants para papéis da API.
    op.execute("ALTER TABLE friend_chats ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE friend_chat_messages ENABLE ROW LEVEL SECURITY")
    _revoke_from_api_roles("REVOKE ALL ON TABLE friend_chats FROM %I")
    _revoke_from_api_roles("REVOKE ALL ON TABLE friend_chat_messages FROM %I")


def downgrade() -> None:
    op.drop_index(
        "ix_friend_chat_message_chat_created",
        table_name="friend_chat_messages",
    )
    op.drop_table("friend_chat_messages")
    op.drop_index("ix_friend_chat_high_updated", table_name="friend_chats")
    op.drop_index("ix_friend_chat_low_updated", table_name="friend_chats")
    op.drop_table("friend_chats")
