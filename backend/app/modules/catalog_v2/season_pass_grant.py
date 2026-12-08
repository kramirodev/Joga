"""Concessão administrativa do Passe de Elite, sem cobrança (beta/teste).

A concessão é um caminho separado do checkout: não cria ``purchase_payments``,
não passa pelo PSP e não lança no ledger. O passe nasce ``active`` com
``amount_cents = 0``, vigente até o fim da temporada corrente, e entrega os
tickets inclusos uma única vez. A auditoria (ator, alvo e motivo) fica na
camada de API, onde o ``platform_admin`` é conhecido.

Idempotência: se já existe passe de temporada ativo na janela vigente, a
chamada devolve o mesmo registro com ``created = False``.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.catalog_v2.checkout import PASS_DELIVERY_REF, active_season_pass
from app.modules.catalog_v2.errors import CatalogV2ProductNotFound
from app.modules.catalog_v2.models import CatalogV2SeasonPass, CatalogV2SeasonPassDelivery
from app.modules.catalog_v2.pricing import SEASON_PASS_KIND
from app.modules.catalog_v2.seed import PASS_CODE, get_active_product
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.passes.service import add_months
from app.modules.season.service import seed_current_season
from app.modules.tickets.service import grant

GRANT_MONTHS = 3


@dataclass(frozen=True)
class SeasonPassGrant:
    season_pass: CatalogV2SeasonPass
    created: bool


def grant_active_season_pass(
    session: Session,
    user_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> SeasonPassGrant:
    """Concede o Passe de Elite ativo na temporada corrente, sem cobrança."""

    moment = ensure_utc(now or utcnow())
    existing = active_season_pass(session, user_id, now=moment)
    if existing is not None:
        return SeasonPassGrant(existing, False)

    product = get_active_product(session, PASS_CODE)
    if product is None or product.kind != SEASON_PASS_KIND:
        raise CatalogV2ProductNotFound(PASS_CODE)

    season = seed_current_season(session, moment)
    starts_at = moment
    ends_at = ensure_utc(season.ends_at)
    if ends_at <= starts_at:
        ends_at = add_months(starts_at, GRANT_MONTHS)

    season_pass = CatalogV2SeasonPass(
        user_id=user_id,
        product_id=product.id,
        season_id=season.id,
        amount_cents=0,
        payment_method="pix",
        installments=1,
        catalog_version=product.catalog_version,
        price_snapshot={"grant": True, "charged": False},
        status="active",
        starts_at=starts_at,
        ends_at=ends_at,
        paid_at=None,
    )
    try:
        with session.begin_nested():
            session.add(season_pass)
            session.flush()
    except IntegrityError:
        # Corrida com outra concessão/compra: a unique parcial devolve a linha
        # vencedora e não há segunda entrega de tickets.
        session.expire_all()
        winner = active_season_pass(session, user_id, now=moment)
        if winner is None:
            raise
        return SeasonPassGrant(winner, False)

    tickets_included = int(product.tickets_included or 0)
    delivery = CatalogV2SeasonPassDelivery(
        season_pass_id=season_pass.id,
        tickets=tickets_included,
        granted_at=moment,
        expires_at=ends_at,
        status="delivered",
        delivered_at=moment,
    )
    session.add(delivery)
    session.flush()
    if tickets_included > 0:
        grant(
            session,
            user_id,
            tickets_included,
            source="pass",
            idempotency_key=f"catalog_v2:{season_pass.id}:delivery",
            ref_type=PASS_DELIVERY_REF,
            ref_id=delivery.id,
            period=moment.strftime("%Y-%m"),
            expires_at=ends_at,
        )
    season_pass.tickets_granted = tickets_included
    session.flush()
    return SeasonPassGrant(season_pass, True)


__all__ = ["SeasonPassGrant", "grant_active_season_pass"]
