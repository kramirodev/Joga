"""permite o papel FINANCE nos vínculos de organização

Revision ID: c3d4e5f6a7b8
Revises: b2c3d4e5f6a7
Create Date: 2026-12-08 00:00:00.000000

O papel ``FINANCE`` concede apenas leitura da organização e do financeiro. A
sua inclusão na constraint mantém o banco alinhado ao enum da aplicação, sem
alterar nenhum vínculo existente.

A constraint antiga nasceu com nome autogerado pela convenção de nomes do
SQLAlchemy. Por isso o upgrade descobre por ``pg_constraint`` qualquer check de
``role`` na tabela (em vez de presumir o nome) e só então cria o nome canônico
``ck_organization_memberships_role_valid``.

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

TABLE = "organization_memberships"
CONSTRAINT = "ck_organization_memberships_role_valid"
CURRENT_ROLES = "role IN ('OWNER', 'ADMIN', 'OPERATOR', 'FINANCE')"
PREVIOUS_ROLES = "role IN ('OWNER', 'ADMIN', 'OPERATOR')"

# O nome da constraint criada pela migração a1b2c3d4e5f6 depende da convenção
# de nomes do SQLAlchemy e pode variar (inclusive truncado com hash). O bloco
# abaixo identifica o check pelo conteúdo armazenado no PostgreSQL.
_DROP_ROLE_CHECKS = f"""
DO $$
DECLARE
    existing_constraint text;
BEGIN
    FOR existing_constraint IN
        SELECT c.conname
        FROM pg_constraint c
        WHERE c.conrelid = '{TABLE}'::regclass
          AND c.contype = 'c'
          AND lower(pg_get_constraintdef(c.oid)) LIKE '%role%'
          AND lower(pg_get_constraintdef(c.oid)) LIKE '%owner%'
          AND lower(pg_get_constraintdef(c.oid)) LIKE '%operator%'
    LOOP
        EXECUTE format(
            'ALTER TABLE {TABLE} DROP CONSTRAINT %I',
            existing_constraint
        );
    END LOOP;
END
$$;
"""


def upgrade() -> None:
    """Inclui ``FINANCE`` na lista de papéis aceitos pelo banco."""
    op.execute(_DROP_ROLE_CHECKS)
    op.execute(f"ALTER TABLE {TABLE} ADD CONSTRAINT {CONSTRAINT} CHECK ({CURRENT_ROLES})")


def downgrade() -> None:
    """Volta à lista anterior, removendo antes os vínculos financeiros."""
    op.execute(f"DELETE FROM {TABLE} WHERE role = 'FINANCE'")
    op.execute(f"ALTER TABLE {TABLE} DROP CONSTRAINT IF EXISTS {CONSTRAINT}")
    op.execute(f"ALTER TABLE {TABLE} ADD CONSTRAINT {CONSTRAINT} CHECK ({PREVIOUS_ROLES})")
