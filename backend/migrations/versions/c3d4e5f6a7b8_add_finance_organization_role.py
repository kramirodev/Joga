"""permite o papel FINANCE nos vínculos de organização

Revision ID: c3d4e5f6a7b8
Revises: b2c3d4e5f6a7
Create Date: 2026-12-08 00:00:00.000000

O papel ``FINANCE`` concede apenas leitura da organização e do financeiro. A
sua inclusão na constraint mantém o banco alinhado ao enum da aplicação, sem
alterar nenhum vínculo existente.

No downgrade, vínculos ``FINANCE`` são removidos antes de restaurar a constraint
antiga: convertê-los em ``OPERATOR`` daria a essas pessoas gestão de quadras e
reservas, contrariando o menor privilégio.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "c3d4e5f6a7b8"
down_revision: str | Sequence[str] | None = "b2c3d4e5f6a7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CONSTRAINT = "ck_organization_memberships_role_valid"
TABLE = "organization_memberships"


def upgrade() -> None:
    """Inclui ``FINANCE`` na lista de papéis aceitos pelo banco."""
    op.drop_constraint(CONSTRAINT, TABLE, type_="check")
    op.create_check_constraint(
        CONSTRAINT,
        TABLE,
        "role IN ('OWNER', 'ADMIN', 'OPERATOR', 'FINANCE')",
    )


def downgrade() -> None:
    """Volta à lista anterior, removendo antes os vínculos financeiros."""
    op.execute(f"DELETE FROM {TABLE} WHERE role = 'FINANCE'")
    op.drop_constraint(CONSTRAINT, TABLE, type_="check")
    op.create_check_constraint(
        CONSTRAINT,
        TABLE,
        "role IN ('OWNER', 'ADMIN', 'OPERATOR')",
    )
