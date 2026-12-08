"""une os heads de chargebacks e friend_chats

Revision ID: b2c3d4e5f6a7
Revises: d1e3f5a7b9c2, f1e2d3c4b5a6
Create Date: 2026-12-08 00:00:00.000000

As migracoes ``d1e3f5a7b9c2`` (chargebacks) e ``f1e2d3c4b5a6`` (friend_chats)
nasceram ambas sobre ``a4d8e2f6b1c9`` e entraram na main em PRs paralelos,
deixando dois heads. Esta revisao vazia apenas religa a cadeia em um head
unico; nao cria nem altera schema.
"""

from __future__ import annotations

from collections.abc import Sequence

revision: str = "b2c3d4e5f6a7"
down_revision: str | Sequence[str] | None = ("d1e3f5a7b9c2", "f1e2d3c4b5a6")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
