"""aposenta a importação do Instagram no avatar

Revision ID: e3f4a5b6c7d8
Revises: d2e3f4a5b6c7
Create Date: 2026-12-08 00:00:00.000000

A foto de avatar passa a ser somente upload próprio (``source='upload'``) ou
preset. Não há usuários reais no beta: as linhas de ``instagram_scrape`` são
apagadas em vez de migradas, e o storage físico delas não é tocado aqui (a
limpeza de objeto é operacional, fora da migração).

O downgrade recria a forma antiga da tabela, mas não restaura linhas apagadas
nem os arquivos correspondentes.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e3f4a5b6c7d8"
down_revision: str | Sequence[str] | None = "d2e3f4a5b6c7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("DELETE FROM user_avatars WHERE source = 'instagram_scrape'")

    # Nomes curtos: a convenção de nomes do repositório prefixa ``ck_<tabela>_``.
    op.drop_constraint("instagram_scrape_complete", "user_avatars", type_="check")
    op.drop_constraint("source_valid", "user_avatars", type_="check")
    op.create_check_constraint(
        "source_valid",
        "user_avatars",
        "source IN ('preset', 'upload')",
    )

    op.drop_column("user_avatars", "source_url")
    op.drop_column("user_avatars", "imported_at")


def downgrade() -> None:
    op.add_column(
        "user_avatars",
        sa.Column("source_url", sa.String(length=300), nullable=True),
    )
    op.add_column(
        "user_avatars",
        sa.Column("imported_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.drop_constraint("source_valid", "user_avatars", type_="check")
    op.create_check_constraint(
        "source_valid",
        "user_avatars",
        "source IN ('instagram_scrape', 'preset', 'upload')",
    )
    op.create_check_constraint(
        "instagram_scrape_complete",
        "user_avatars",
        "source <> 'instagram_scrape' OR (storage_key IS NOT NULL AND imported_at IS NOT NULL)",
    )
