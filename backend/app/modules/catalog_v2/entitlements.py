"""Resolução de entitlements do catálogo v2 (ADR 0079 §1).

O direito é derivado do produto efetivamente vigente do jogador — assinatura
ou passe de temporada — e da linha de ``catalog_v2_product_entitlements``.
Nunca vem do cliente, de flag de compra ou de cache. Produto sem o
entitlement não libera a capacidade, mesmo que seja de outra família.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.catalog_v2.checkout import active_season_pass, active_subscription
from app.modules.catalog_v2.models import CatalogV2ProductEntitlement
from app.modules.identity.clock import utcnow

PRIVATE_LOBBY_ENTITLEMENT = "private_lobby"


def has_entitlement(
    session: Session,
    user_id: uuid.UUID,
    entitlement_key: str,
    *,
    now: datetime | None = None,
) -> bool:
    """Indica se algum produto vigente do jogador habilita a chave."""

    moment = now or utcnow()
    product_ids: set[uuid.UUID] = set()

    subscription = active_subscription(session, user_id, now=moment)
    if subscription is not None:
        product_ids.add(subscription.product_id)

    season_pass = active_season_pass(session, user_id, now=moment)
    if season_pass is not None:
        product_ids.add(season_pass.product_id)

    if not product_ids:
        return False

    found = session.scalars(
        select(CatalogV2ProductEntitlement.id).where(
            CatalogV2ProductEntitlement.product_id.in_(product_ids),
            CatalogV2ProductEntitlement.entitlement_key == entitlement_key,
        )
    ).first()
    return found is not None


__all__ = ["PRIVATE_LOBBY_ENTITLEMENT", "has_entitlement"]
