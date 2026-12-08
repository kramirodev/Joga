"""Contrato do Passe de Elite para o jogador (GET /me/season-pass).

O cliente nunca infere entitlement: ``active``, ``source``, ``status``,
``expires_at``, ``benefits`` e ``purchase_available`` vêm todos do servidor.
A leitura é autenticada e usa a mesma regra unificada de ``passes.service``
(assinatura ativa ou passe de temporada ativo). Não expõe PII nem credenciais.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.catalog_v2.checkout import current_season_pass, installments_for
from app.modules.catalog_v2.entitlements import SEASON_PASS_BENEFITS, benefits_for_product
from app.modules.catalog_v2.errors import CatalogV2PriceNotFound, CatalogV2ProductNotFound
from app.modules.catalog_v2.seed import PASS_CODE, get_active_product
from app.modules.catalog_v2.service import (
    quote_for_product,
    season_pass_purchase_enabled,
)
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.passes.service import active_pass_entitlement

router = APIRouter(prefix="/me", tags=["season-pass"])


class SeasonPassOfferView(BaseModel):
    """Oferta vigente do Passe de Elite, com preço resolvido no servidor."""

    product_code: str
    label: str
    months: int
    tickets_included: int
    pix_cents: int
    card_1x_cents: int
    card_3x_cents: int
    card_3x_installments_cents: list[int]


class SeasonPassStateView(BaseModel):
    active: bool
    source: Literal["subscription", "season_pass"] | None
    status: str
    expires_at: datetime | None
    season_pass_id: UUID | None
    benefits: list[str]
    purchase_available: bool
    offer: SeasonPassOfferView | None


def _offer(session: Session) -> SeasonPassOfferView | None:
    product = get_active_product(session, PASS_CODE)
    if product is None or product.tickets_included is None:
        return None
    try:
        pix = quote_for_product(
            session,
            product_code=product.code,
            payment_method="pix",
            installments=1,
        )
        card_1x = quote_for_product(
            session,
            product_code=product.code,
            payment_method="card",
            installments=1,
        )
        card_3x = quote_for_product(
            session,
            product_code=product.code,
            payment_method="card",
            installments=3,
        )
    except (CatalogV2ProductNotFound, CatalogV2PriceNotFound):
        return None
    return SeasonPassOfferView(
        product_code=product.code,
        label=product.label,
        months=product.months,
        tickets_included=int(product.tickets_included),
        pix_cents=pix.amount_cents,
        card_1x_cents=card_1x.amount_cents,
        card_3x_cents=card_3x.amount_cents,
        card_3x_installments_cents=installments_for(card_3x.amount_cents, 3),
    )


def season_pass_view(
    session: Session,
    user_id: UUID,
    settings: Settings,
) -> SeasonPassStateView:
    """Estado do Passe de Elite com a regra única de entitlement.

    Compartilhado por ``GET /me/season-pass`` e pelo bloco do bootstrap; o
    cliente nunca infere ``active``, ``source`` ou ``purchase_available``.
    """

    moment = ensure_utc(utcnow())
    entitlement = active_pass_entitlement(session, user_id, moment)
    season_pass = current_season_pass(session, user_id)

    if entitlement.active:
        status = "active"
    elif season_pass is not None:
        # Passe marcado como ativo mas fora da janela ainda não foi fechado
        # pelo worker; o contrato responde expirado sem alterar o banco.
        status = "expired" if season_pass.status == "active" else season_pass.status
    else:
        status = "none"

    if entitlement.source == "season_pass":
        benefits = list(SEASON_PASS_BENEFITS)
    elif entitlement.source == "subscription" and entitlement.product_id is not None:
        benefits = benefits_for_product(session, entitlement.product_id)
    elif entitlement.source == "subscription":
        benefits = ["tickets"]
    else:
        benefits = []

    offer = _offer(session)
    purchase_available = (
        season_pass_purchase_enabled(settings) and not entitlement.active and offer is not None
    )

    expires_at = entitlement.expires_at
    if expires_at is None and season_pass is not None and season_pass.ends_at is not None:
        expires_at = ensure_utc(season_pass.ends_at)

    return SeasonPassStateView(
        active=entitlement.active,
        source=entitlement.source,
        status=status,
        expires_at=expires_at,
        season_pass_id=season_pass.id if season_pass is not None else None,
        benefits=benefits,
        purchase_available=purchase_available,
        offer=offer if purchase_available else None,
    )


@router.get("/season-pass", response_model=SeasonPassStateView)
def read_season_pass_state(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SeasonPassStateView:
    """Estado do Passe de Elite e direito de passe vigente do próprio jogador."""

    return season_pass_view(session, current.user_id, settings)


__all__ = ["SeasonPassStateView", "router"]
