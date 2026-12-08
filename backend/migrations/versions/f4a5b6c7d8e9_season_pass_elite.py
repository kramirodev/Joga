"""Passe de Elite: rótulo do produto e concessão sem cobrança

Revision ID: f4a5b6c7d8e9
Revises: e3f4a5b6c7d8
Create Date: 2026-12-08 00:00:00.000000

- Renomeia o rótulo servido ao jogador de "Passe de temporada" para
  "Passe de Elite". O código interno ``passe_temporada`` e as tabelas/campos
  não mudam.
- Permite ``amount_cents = 0`` em ``catalog_v2_season_passes`` para identificar
  a concessão administrativa de teste, que não cria cobrança nem lançamento no
  ledger. O downgrade converte eventuais linhas concedidas para 1 centavo antes
  de restaurar a constraint antiga (nenhum valor apagado).

Não toca em ``pass_plans``/``pass_subscriptions`` do piloto da ADR 0070.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "f4a5b6c7d8e9"
down_revision: str | Sequence[str] | None = "e3f4a5b6c7d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_LABEL = "Passe de temporada"
NEW_LABEL = "Passe de Elite"


def upgrade() -> None:
    op.execute(
        f"UPDATE catalog_v2_products SET label = '{NEW_LABEL}' WHERE code = 'passe_temporada'"
    )
    op.drop_constraint("amount_positive", "catalog_v2_season_passes", type_="check")
    op.create_check_constraint(
        "amount_non_negative",
        "catalog_v2_season_passes",
        "amount_cents >= 0",
    )


def downgrade() -> None:
    # Preserva a linha; a constraint antiga não aceita zero.
    op.execute("UPDATE catalog_v2_season_passes SET amount_cents = 1 WHERE amount_cents = 0")
    op.drop_constraint("amount_non_negative", "catalog_v2_season_passes", type_="check")
    op.create_check_constraint(
        "amount_positive",
        "catalog_v2_season_passes",
        "amount_cents > 0",
    )
    op.execute(
        f"UPDATE catalog_v2_products SET label = '{OLD_LABEL}' WHERE code = 'passe_temporada'"
    )
