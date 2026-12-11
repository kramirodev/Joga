"""Passe de Elite sem ingressos: benefícios e trilha apenas

Revision ID: e6a1b2c3d4f5
Revises: 8f3a1c9d2e4b
Create Date: 2026-12-10 00:00:00.000000

Migração de dados aditiva. A decisão de produto de 2026-12-10 removeu os
ingressos do ``passe_temporada``: ele passa a conceder somente
``season_track``, ``cosmetics``, ``advanced_stats``, ``private_lobby`` e
``cep_search``.

- Atualiza a linha existente do produto para ``tickets_included = 0``, sem
  tocar no preço, no rótulo nem em ``catalog_version``.
- Remove o entitlement ``tickets`` apenas do ``passe_temporada``; as três
  assinaturas mensais continuam com o entitlement intacto.
- Instalações novas passam por esta revisão depois do seed da P0, então também
  terminam com zero ingressos e sem o entitlement.

O downgrade restaura o valor e o entitlement anteriores, sem apagar linhas de
passes já comprados, entregas, lotes ou lançamentos existentes.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "e6a1b2c3d4f5"
down_revision: str | Sequence[str] | None = "8f3a1c9d2e4b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PASS_CODE = "passe_temporada"
OLD_TICKETS_INCLUDED = 6
CATALOG_NAMESPACE = uuid.UUID("a6d5f1e2-7b3c-4f8a-9d10-5e6f7a8b9c0d")


def _entitlement_id() -> uuid.UUID:
    return uuid.uuid5(CATALOG_NAMESPACE, f"entitlement:{PASS_CODE}:tickets")


def upgrade() -> None:
    bind = op.get_bind()
    bind.execute(
        text("UPDATE catalog_v2_products SET tickets_included = 0 WHERE code = :code"),
        {"code": PASS_CODE},
    )
    bind.execute(
        text(
            "DELETE FROM catalog_v2_product_entitlements "
            "WHERE entitlement_key = 'tickets' "
            "AND product_id = (SELECT id FROM catalog_v2_products WHERE code = :code)"
        ),
        {"code": PASS_CODE},
    )


def downgrade() -> None:
    bind = op.get_bind()
    bind.execute(
        text(
            "UPDATE catalog_v2_products SET tickets_included = :tickets_included WHERE code = :code"
        ),
        {"tickets_included": OLD_TICKETS_INCLUDED, "code": PASS_CODE},
    )
    product_id = bind.execute(
        text("SELECT id FROM catalog_v2_products WHERE code = :code"),
        {"code": PASS_CODE},
    ).scalar()
    if product_id is None:
        return
    bind.execute(
        text(
            "INSERT INTO catalog_v2_product_entitlements "
            "(id, product_id, entitlement_key) "
            "SELECT :id, :product_id, 'tickets' "
            "WHERE NOT EXISTS ("
            "  SELECT 1 FROM catalog_v2_product_entitlements "
            "  WHERE product_id = :product_id AND entitlement_key = 'tickets'"
            ")"
        ),
        {"id": _entitlement_id(), "product_id": product_id},
    )
