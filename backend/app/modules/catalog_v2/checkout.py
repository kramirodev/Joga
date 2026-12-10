"""Ciclo de compra, ativação, recibo e reembolso do catálogo v2 (ADR 0079 P1).

Regras:
- preço congelado no contrato a partir de ``quote_for_product``; ativação só
  com pagamento confirmado (webhook ou sync);
- assinatura entrega um ciclo mensal; passe entrega os 6 tickets uma vez, com
  validade da temporada de 3 meses;
- tickets usam ``tickets.service.grant`` com ``ref_type`` próprio e chave de
  idempotência determinística;
- receita e reembolso passam pelo ledger de dupla entrada;
- repetir webhook/sync não entrega nem lança de novo;
- reembolso proporcional é reversível por flag e auditado com IP hash.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import request_context
from app.core.config import Settings
from app.modules.catalog_v2.errors import (
    CatalogV2AlreadyActive,
    CatalogV2Conflict,
    CatalogV2InvalidPayment,
    CatalogV2NotFound,
    CatalogV2PaymentRequired,
    CatalogV2ProductNotFound,
    CatalogV2RefundFailed,
    CatalogV2RefundNotAllowed,
    CatalogV2RefundPending,
)
from app.modules.catalog_v2.models import (
    CatalogV2Product,
    CatalogV2Refund,
    CatalogV2SeasonPass,
    CatalogV2SeasonPassDelivery,
    CatalogV2Subscription,
    CatalogV2SubscriptionCycle,
)
from app.modules.catalog_v2.pricing import (
    SEASON_PASS_KIND,
    SUBSCRIPTION_KIND,
    split_installments,
)
from app.modules.catalog_v2.refund import (
    PASS_MONTHS,
    RefundCalculation,
    refund_window_ends_at,
    season_pass_refund,
    subscription_refund,
    within_refund_window,
)
from app.modules.catalog_v2.seed import get_active_product
from app.modules.catalog_v2.service import price_snapshot, quote_for_product
from app.modules.finance.events import record_event
from app.modules.identity.audit import record_audit
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.ledger.flow import (
    post_catalog_v2_delivery,
    post_catalog_v2_refund,
    post_catalog_v2_sale,
)
from app.modules.passes.service import add_months
from app.modules.payments.adapter import ProviderStatus, PspAdapter
from app.modules.payments.purchase import apply_status, payment_for
from app.modules.tickets.models import TicketLedgerEntry, TicketLot
from app.modules.tickets.service import grant

SUBSCRIPTION_REF = "catalog_v2_subscription"
SEASON_PASS_REF = "catalog_v2_season_pass"
CYCLE_REF = "catalog_v2_cycle"
PASS_DELIVERY_REF = "catalog_v2_pass"
REFUND_REF = "catalog_v2_refund"


def _record_catalog_refund(
    session: Session,
    *,
    user_id: uuid.UUID,
    ref_type: str,
    reference_id: uuid.UUID,
    amount_cents: int,
    reason: str,
    payment_method: str,
    plan_code: str,
    cycle_months: int,
    occurred_at: datetime,
) -> None:
    """Registra o fato de reembolso nos dois vocabulários do extrato."""

    metadata = {
        "sku": ref_type,
        "plan_code": plan_code,
        "cycle_months": cycle_months,
        "payment_method": payment_method,
        "reason": reason,
    }
    record_event(
        session,
        "payment.refunded",
        user_id=user_id,
        ref_type=ref_type,
        ref_id=reference_id,
        amount_cents=amount_cents,
        occurred_at=occurred_at,
        metadata=metadata,
        dedupe_key=f"payment.refunded:{reference_id}",
    )
    record_event(
        session,
        "pass.refunded",
        user_id=user_id,
        ref_type=ref_type,
        ref_id=reference_id,
        amount_cents=amount_cents,
        occurred_at=occurred_at,
        metadata=metadata,
        dedupe_key=f"pass.refunded:{reference_id}",
    )


@dataclass(frozen=True)
class TicketUsage:
    grant: int
    redeemed: int
    remaining: int


def _lock_subscription(session: Session, subscription_id: uuid.UUID) -> CatalogV2Subscription:
    subscription = session.scalars(
        select(CatalogV2Subscription)
        .where(CatalogV2Subscription.id == subscription_id)
        .with_for_update()
    ).first()
    if subscription is None:
        raise CatalogV2NotFound("assinatura inexistente")
    return subscription


def _lock_season_pass(session: Session, season_pass_id: uuid.UUID) -> CatalogV2SeasonPass:
    season_pass = session.scalars(
        select(CatalogV2SeasonPass)
        .where(CatalogV2SeasonPass.id == season_pass_id)
        .with_for_update()
    ).first()
    if season_pass is None:
        raise CatalogV2NotFound("passe inexistente")
    return season_pass


def get_subscription(
    session: Session, user_id: uuid.UUID, subscription_id: uuid.UUID
) -> CatalogV2Subscription:
    subscription = session.get(CatalogV2Subscription, subscription_id)
    if subscription is None or subscription.user_id != user_id:
        raise CatalogV2NotFound("assinatura inexistente")
    return subscription


def get_season_pass(
    session: Session, user_id: uuid.UUID, season_pass_id: uuid.UUID
) -> CatalogV2SeasonPass:
    season_pass = session.get(CatalogV2SeasonPass, season_pass_id)
    if season_pass is None or season_pass.user_id != user_id:
        raise CatalogV2NotFound("passe inexistente")
    return season_pass


def current_subscription(session: Session, user_id: uuid.UUID) -> CatalogV2Subscription | None:
    return session.scalars(
        select(CatalogV2Subscription)
        .where(CatalogV2Subscription.user_id == user_id)
        .order_by(
            (CatalogV2Subscription.status == "active").desc(),
            CatalogV2Subscription.created_at.desc(),
            CatalogV2Subscription.id.desc(),
        )
    ).first()


def current_season_pass(session: Session, user_id: uuid.UUID) -> CatalogV2SeasonPass | None:
    return session.scalars(
        select(CatalogV2SeasonPass)
        .where(CatalogV2SeasonPass.user_id == user_id)
        .order_by(
            (CatalogV2SeasonPass.status == "active").desc(),
            CatalogV2SeasonPass.created_at.desc(),
            CatalogV2SeasonPass.id.desc(),
        )
    ).first()


def active_subscription(
    session: Session, user_id: uuid.UUID, *, now: datetime | None = None
) -> CatalogV2Subscription | None:
    moment = ensure_utc(now or utcnow())
    rows = session.scalars(
        select(CatalogV2Subscription).where(
            CatalogV2Subscription.user_id == user_id,
            CatalogV2Subscription.status == "active",
        )
    ).all()
    for row in rows:
        if row.starts_at is None or row.ends_at is None:
            continue
        if ensure_utc(row.starts_at) <= moment < ensure_utc(row.ends_at):
            return row
    return None


def active_season_pass(
    session: Session, user_id: uuid.UUID, *, now: datetime | None = None
) -> CatalogV2SeasonPass | None:
    moment = ensure_utc(now or utcnow())
    rows = session.scalars(
        select(CatalogV2SeasonPass).where(
            CatalogV2SeasonPass.user_id == user_id,
            CatalogV2SeasonPass.status == "active",
        )
    ).all()
    for row in rows:
        if row.starts_at is None or row.ends_at is None:
            continue
        if ensure_utc(row.starts_at) <= moment < ensure_utc(row.ends_at):
            return row
    return None


def _prior_paid_subscription(
    session: Session, subscription: CatalogV2Subscription
) -> CatalogV2Subscription | None:
    """Assinatura paga anterior do mesmo jogador; ``None`` na primeira compra."""

    return session.scalars(
        select(CatalogV2Subscription)
        .where(
            CatalogV2Subscription.user_id == subscription.user_id,
            CatalogV2Subscription.id != subscription.id,
            CatalogV2Subscription.paid_at.is_not(None),
            CatalogV2Subscription.status.in_(("active", "expired", "past_due")),
        )
        .order_by(CatalogV2Subscription.created_at.desc())
        .limit(1)
    ).first()


def _prior_paid_season_pass(
    session: Session, season_pass: CatalogV2SeasonPass
) -> CatalogV2SeasonPass | None:
    """Passe de temporada pago anterior do mesmo jogador, se houver."""

    return session.scalars(
        select(CatalogV2SeasonPass)
        .where(
            CatalogV2SeasonPass.user_id == season_pass.user_id,
            CatalogV2SeasonPass.id != season_pass.id,
            CatalogV2SeasonPass.paid_at.is_not(None),
            CatalogV2SeasonPass.status.in_(("active", "expired")),
        )
        .order_by(CatalogV2SeasonPass.created_at.desc())
        .limit(1)
    ).first()


def create_subscription(
    session: Session,
    user_id: uuid.UUID,
    *,
    plan_code: str,
    payment_method: str,
    installments: int,
    now: datetime | None = None,
) -> CatalogV2Subscription:
    """Registra a intenção com preço do banco. Nada é entregue antes do Pix."""

    moment = now or utcnow()
    product = get_active_product(session, plan_code)
    if product is None or product.kind != SUBSCRIPTION_KIND:
        raise CatalogV2ProductNotFound(plan_code)
    if active_subscription(session, user_id, now=moment) is not None:
        raise CatalogV2AlreadyActive("já existe assinatura vigente")
    quote = quote_for_product(
        session,
        product_code=product.code,
        payment_method=payment_method,
        installments=installments,
    )
    subscription = CatalogV2Subscription(
        user_id=user_id,
        product_id=product.id,
        plan_code=product.code,
        tickets_per_month=int(product.tickets_per_month or 0),
        amount_cents=quote.amount_cents,
        payment_method=quote.payment_method,
        installments=1,
        catalog_version=quote.catalog_version,
        price_snapshot=price_snapshot(quote),
        status="pending",
    )
    session.add(subscription)
    session.flush()
    return subscription


def create_season_pass(
    session: Session,
    user_id: uuid.UUID,
    *,
    product_code: str,
    payment_method: str,
    installments: int,
    now: datetime | None = None,
) -> CatalogV2SeasonPass:
    """Registra a compra única do passe com preço congelado."""

    moment = now or utcnow()
    product = get_active_product(session, product_code)
    if product is None or product.kind != SEASON_PASS_KIND:
        raise CatalogV2ProductNotFound(product_code)
    if active_season_pass(session, user_id, now=moment) is not None:
        raise CatalogV2AlreadyActive("já existe passe vigente")
    quote = quote_for_product(
        session,
        product_code=product.code,
        payment_method=payment_method,
        installments=installments,
    )
    season_pass = CatalogV2SeasonPass(
        user_id=user_id,
        product_id=product.id,
        amount_cents=quote.amount_cents,
        payment_method=quote.payment_method,
        installments=quote.installments,
        catalog_version=quote.catalog_version,
        price_snapshot=price_snapshot(quote),
        status="pending",
    )
    session.add(season_pass)
    session.flush()
    return season_pass


def _cycle_for(
    session: Session, subscription_id: uuid.UUID, month_index: int
) -> CatalogV2SubscriptionCycle | None:
    return session.scalars(
        select(CatalogV2SubscriptionCycle).where(
            CatalogV2SubscriptionCycle.subscription_id == subscription_id,
            CatalogV2SubscriptionCycle.month_index == month_index,
        )
    ).first()


def cycles_for(session: Session, subscription_id: uuid.UUID) -> list[CatalogV2SubscriptionCycle]:
    return list(
        session.scalars(
            select(CatalogV2SubscriptionCycle)
            .where(CatalogV2SubscriptionCycle.subscription_id == subscription_id)
            .order_by(CatalogV2SubscriptionCycle.month_index.asc())
        ).all()
    )


def delivery_for(session: Session, season_pass_id: uuid.UUID) -> CatalogV2SeasonPassDelivery | None:
    return session.scalars(
        select(CatalogV2SeasonPassDelivery).where(
            CatalogV2SeasonPassDelivery.season_pass_id == season_pass_id
        )
    ).first()


def _ticket_usage(session: Session, ref_type: str, ref_id: uuid.UUID) -> TicketUsage:
    lot = session.scalars(
        select(TicketLot).where(
            TicketLot.ref_type == ref_type,
            TicketLot.ref_id == ref_id,
        )
    ).first()
    if lot is None:
        return TicketUsage(grant=0, redeemed=0, remaining=0)
    redeemed = max(0, lot.original_amount - lot.remaining)
    return TicketUsage(
        grant=lot.original_amount,
        redeemed=redeemed,
        remaining=lot.remaining,
    )


def subscription_usage(session: Session, subscription: CatalogV2Subscription) -> TicketUsage:
    cycles = cycles_for(session, subscription.id)
    if not cycles:
        return TicketUsage(grant=0, redeemed=0, remaining=0)
    return _ticket_usage(session, CYCLE_REF, cycles[-1].id)


def season_pass_usage(session: Session, season_pass: CatalogV2SeasonPass) -> TicketUsage:
    delivery = delivery_for(session, season_pass.id)
    if delivery is None:
        return TicketUsage(grant=0, redeemed=0, remaining=0)
    return _ticket_usage(session, PASS_DELIVERY_REF, delivery.id)


def activate_catalog_subscription(
    session: Session,
    subscription_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> CatalogV2Subscription:
    """Ativa o contrato pago e entrega o ciclo mensal uma única vez."""

    moment = ensure_utc(now or utcnow())
    subscription = _lock_subscription(session, subscription_id)
    if subscription.status == "active":
        return subscription
    if subscription.status not in {"pending", "past_due", "refunded"}:
        raise CatalogV2Conflict("subscription_not_activatable")
    if subscription.status == "refunded":
        return subscription

    starts_at = ensure_utc(subscription.starts_at) if subscription.starts_at else moment
    ends_at = add_months(starts_at, 1)
    subscription.status = "active"
    subscription.starts_at = starts_at
    subscription.ends_at = ends_at
    subscription.paid_at = subscription.paid_at or moment

    post_catalog_v2_sale(
        session,
        reference_id=subscription.id,
        ref_type=SUBSCRIPTION_REF,
        amount_cents=subscription.amount_cents,
        now=moment,
    )
    cycle = _cycle_for(session, subscription.id, 1)
    if cycle is None:
        cycle = CatalogV2SubscriptionCycle(
            subscription_id=subscription.id,
            month_index=1,
            tickets=subscription.tickets_per_month,
            period=starts_at.strftime("%Y-%m"),
            starts_at=starts_at,
            ends_at=ends_at,
            status="delivered",
            delivered_at=moment,
        )
        session.add(cycle)
        session.flush()
    else:
        cycle.status = "delivered"
        cycle.delivered_at = cycle.delivered_at or moment
    grant(
        session,
        subscription.user_id,
        cycle.tickets,
        source="pass",
        idempotency_key=f"catalog_v2:{subscription.id}:cycle:{cycle.month_index}",
        ref_type=CYCLE_REF,
        ref_id=cycle.id,
        period=cycle.period,
        expires_at=ensure_utc(cycle.ends_at),
    )
    post_catalog_v2_delivery(
        session,
        reference_id=subscription.id,
        ref_type=SUBSCRIPTION_REF,
        period_index=cycle.month_index,
        amount_cents=subscription.amount_cents,
        now=moment,
    )
    session.flush()
    previous = _prior_paid_subscription(session, subscription)
    event_type = "pass.renewed" if previous is not None else "pass.subscribed"
    metadata: dict[str, object] = {
        "sku": SUBSCRIPTION_REF,
        "plan_code": subscription.plan_code,
        "cycle_months": 1,
        "tickets_per_month": subscription.tickets_per_month,
        "payment_method": subscription.payment_method,
        "catalog_version": subscription.catalog_version,
    }
    if previous is not None:
        metadata["renewal_of"] = str(previous.id)
    record_event(
        session,
        event_type,
        user_id=subscription.user_id,
        ref_type=SUBSCRIPTION_REF,
        ref_id=subscription.id,
        amount_cents=subscription.amount_cents,
        occurred_at=moment,
        metadata=metadata,
        dedupe_key=f"{event_type}:{subscription.id}",
    )
    return subscription


def activate_catalog_season_pass(
    session: Session,
    season_pass_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> CatalogV2SeasonPass:
    """Ativa o passe pago e entrega os tickets inclusos uma única vez."""

    moment = ensure_utc(now or utcnow())
    season_pass = _lock_season_pass(session, season_pass_id)
    if season_pass.status == "active":
        return season_pass
    if season_pass.status not in {"pending", "refunded"}:
        raise CatalogV2Conflict("season_pass_not_activatable")
    if season_pass.status == "refunded":
        return season_pass

    starts_at = ensure_utc(season_pass.starts_at) if season_pass.starts_at else moment
    ends_at = add_months(starts_at, PASS_MONTHS)
    product = session.get(CatalogV2Product, season_pass.product_id)
    if product is None or product.tickets_included is None:
        product = get_active_product(session, "passe_temporada")
    tickets_included = int(product.tickets_included or 0) if product else 0
    season_pass.status = "active"
    season_pass.starts_at = starts_at
    season_pass.ends_at = ends_at
    season_pass.paid_at = season_pass.paid_at or moment

    post_catalog_v2_sale(
        session,
        reference_id=season_pass.id,
        ref_type=SEASON_PASS_REF,
        amount_cents=season_pass.amount_cents,
        now=moment,
    )
    delivery = delivery_for(session, season_pass.id)
    if delivery is None:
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
    else:
        delivery.status = "delivered"
        delivery.delivered_at = delivery.delivered_at or moment
    if tickets_included > 0:
        grant(
            session,
            season_pass.user_id,
            tickets_included,
            source="pass",
            idempotency_key=f"catalog_v2:{season_pass.id}:delivery",
            ref_type=PASS_DELIVERY_REF,
            ref_id=delivery.id,
            period=starts_at.strftime("%Y-%m"),
            expires_at=ensure_utc(delivery.expires_at),
        )
    season_pass.tickets_granted = tickets_included
    post_catalog_v2_delivery(
        session,
        reference_id=season_pass.id,
        ref_type=SEASON_PASS_REF,
        period_index=1,
        amount_cents=season_pass.amount_cents // PASS_MONTHS,
        now=moment,
    )
    session.flush()
    previous = _prior_paid_season_pass(session, season_pass)
    event_type = "pass.renewed" if previous is not None else "pass.subscribed"
    metadata: dict[str, object] = {
        "sku": SEASON_PASS_REF,
        "plan_code": product.code if product is not None else "passe_temporada",
        "cycle_months": PASS_MONTHS,
        "tickets_included": tickets_included,
        "payment_method": season_pass.payment_method,
        "catalog_version": season_pass.catalog_version,
    }
    if previous is not None:
        metadata["renewal_of"] = str(previous.id)
    record_event(
        session,
        event_type,
        user_id=season_pass.user_id,
        ref_type=SEASON_PASS_REF,
        ref_id=season_pass.id,
        amount_cents=season_pass.amount_cents,
        occurred_at=moment,
        metadata=metadata,
        dedupe_key=f"{event_type}:{season_pass.id}",
    )
    return season_pass


def simulate_season_pass_payment(
    session: Session,
    user_id: uuid.UUID,
    season_pass_id: uuid.UUID,
    *,
    settings: Settings,
    now: datetime | None = None,
) -> CatalogV2SeasonPass:
    """Aprova a cobrança do passe no PSP simulado (beta/teste).

    Só existe com ``psp_provider="simulator"``; fora do simulador a operação é
    recusada como inexistente (404 na API). A aprovação é a mesma de um webhook
    real: ``apply_status`` marca o pagamento como pago e ativa o passe pela
    regra única. Repetir a chamada não duplica tickets, ledger nem auditoria.
    """

    if settings.psp_provider != "simulator":
        raise CatalogV2NotFound("simulador de pagamento indisponível")
    season_pass = get_season_pass(session, user_id, season_pass_id)
    payment = payment_for(session, SEASON_PASS_REF, season_pass.id)
    if payment is None:
        raise CatalogV2NotFound("cobrança do passe inexistente")

    # ``provider_payment_id`` estável: reusa o do checkout ou deriva do
    # pagamento; repetir a simulação não troca o identificador.
    status = ProviderStatus(
        provider="simulator",
        provider_order_id=payment.provider_order_id or f"SIM-{payment.id.hex.upper()}",
        provider_payment_id=payment.provider_payment_id or f"SIMPAY-{payment.id.hex.upper()}",
        status="approved",
        status_detail="simulated_approval",
        amount_cents=payment.amount_cents,
        external_reference=f"{SEASON_PASS_REF}:{season_pass.id}",
        raw={"simulated": True},
    )
    already_paid = payment.paid_at is not None
    apply_status(
        session,
        payment,
        status,
        now=ensure_utc(now or utcnow()),
        settings=settings,
    )
    if not already_paid:
        record_audit(
            session,
            actor_user_id=user_id,
            action="catalog_v2.season_pass.simulate_payment",
            resource_type="season_pass",
            resource_id=season_pass.id,
            reason="simulated_payment_approval",
            details={
                "payment_id": str(payment.id),
                "provider": "simulator",
                "amount_cents": payment.amount_cents,
            },
        )
    session.flush()
    return season_pass


def revoke_catalog_subscription(
    session: Session,
    subscription_id: uuid.UUID,
    *,
    amount_cents: int,
    now: datetime | None = None,
) -> CatalogV2Subscription:
    """Revoga a assinatura quando o PSP informa reembolso/chargeback."""

    moment = ensure_utc(now or utcnow())
    subscription = _lock_subscription(session, subscription_id)
    if subscription.status == "refunded":
        return subscription
    subscription.status = "refunded"
    subscription.refunded_at = subscription.refunded_at or moment
    for cycle in cycles_for(session, subscription.id):
        if cycle.status in {"scheduled", "delivered"}:
            cycle.status = "cancelled"
            cycle.closed_at = moment
            _revoke_ticket_lot(session, CYCLE_REF, cycle.id, moment)
    post_catalog_v2_refund(
        session,
        reference_id=subscription.id,
        ref_type=SUBSCRIPTION_REF,
        amount_cents=amount_cents,
        now=moment,
    )
    session.flush()
    _record_catalog_refund(
        session,
        user_id=subscription.user_id,
        ref_type=SUBSCRIPTION_REF,
        reference_id=subscription.id,
        amount_cents=amount_cents,
        reason="psp_refund",
        payment_method=subscription.payment_method,
        plan_code=subscription.plan_code,
        cycle_months=1,
        occurred_at=moment,
    )
    return subscription


def revoke_catalog_season_pass(
    session: Session,
    season_pass_id: uuid.UUID,
    *,
    amount_cents: int,
    now: datetime | None = None,
) -> CatalogV2SeasonPass:
    """Revoga o passe quando o PSP informa reembolso/chargeback."""

    moment = ensure_utc(now or utcnow())
    season_pass = _lock_season_pass(session, season_pass_id)
    if season_pass.status == "refunded":
        return season_pass
    season_pass.status = "refunded"
    season_pass.refunded_at = season_pass.refunded_at or moment
    delivery = delivery_for(session, season_pass.id)
    if delivery is not None and delivery.status != "cancelled":
        delivery.status = "cancelled"
        _revoke_ticket_lot(session, PASS_DELIVERY_REF, delivery.id, moment)
    post_catalog_v2_refund(
        session,
        reference_id=season_pass.id,
        ref_type=SEASON_PASS_REF,
        amount_cents=amount_cents,
        now=moment,
    )
    session.flush()
    product = session.get(CatalogV2Product, season_pass.product_id)
    _record_catalog_refund(
        session,
        user_id=season_pass.user_id,
        ref_type=SEASON_PASS_REF,
        reference_id=season_pass.id,
        amount_cents=amount_cents,
        reason="psp_refund",
        payment_method=season_pass.payment_method,
        plan_code=product.code if product is not None else "passe_temporada",
        cycle_months=PASS_MONTHS,
        occurred_at=moment,
    )
    return season_pass


def _revoke_ticket_lot(
    session: Session,
    ref_type: str,
    ref_id: uuid.UUID,
    moment: datetime,
) -> None:
    lot = session.scalars(
        select(TicketLot)
        .where(TicketLot.ref_type == ref_type, TicketLot.ref_id == ref_id)
        .with_for_update()
    ).first()
    if lot is None or lot.remaining <= 0:
        return
    key = f"catalog_v2_revoke:{ref_type}:{ref_id}"
    existing = session.scalars(
        select(TicketLedgerEntry).where(TicketLedgerEntry.idempotency_key == key)
    ).first()
    if existing is None:
        session.add(
            TicketLedgerEntry(
                user_id=lot.user_id,
                amount=-lot.remaining,
                source="expired",
                ref_type=REFUND_REF,
                ref_id=ref_id,
                idempotency_key=key,
            )
        )
    lot.remaining = 0
    session.flush()


def _refund_for(session: Session, kind: str, reference_id: uuid.UUID) -> CatalogV2Refund | None:
    return session.scalars(
        select(CatalogV2Refund).where(
            CatalogV2Refund.kind == kind,
            CatalogV2Refund.reference_id == reference_id,
        )
    ).first()


def subscription_refund_calculation(
    session: Session,
    subscription: CatalogV2Subscription,
    *,
    now: datetime | None = None,
) -> RefundCalculation:
    """Cálculo único da assinatura, usado pelo POST e pela cotação."""

    del now
    usage = subscription_usage(session, subscription)
    paid_unit = int(
        subscription.price_snapshot.get("unit_amount_cents") or 0
    ) or subscription.amount_cents // max(1, subscription.tickets_per_month)
    return subscription_refund(
        unused_tickets=usage.remaining,
        paid_unit_cents=paid_unit,
        payment_method=subscription.payment_method,
        installments=1,
    )


def season_pass_refund_calculation(
    session: Session,
    season_pass: CatalogV2SeasonPass,
    *,
    now: datetime | None = None,
) -> RefundCalculation:
    """Cálculo único do passe, usado pelo POST e pela cotação."""

    moment = ensure_utc(now or utcnow())
    starts_at = ensure_utc(season_pass.starts_at) if season_pass.starts_at is not None else moment
    months_used = 0 if moment <= starts_at else _months_elapsed(starts_at, moment)
    usage = season_pass_usage(session, season_pass)
    return season_pass_refund(
        months_unused=PASS_MONTHS - months_used,
        tickets_redeemed=usage.redeemed,
        payment_method=season_pass.payment_method,
        installments=season_pass.installments,
    )


@dataclass(frozen=True)
class RefundQuote:
    """Cotação sem efeitos colaterais, com os mesmos números do POST."""

    status: Literal["quoted", "processed", "pending", "failed"]
    eligible: bool
    gross_cents: int
    fee_cents: int
    deduction_cents: int
    net_cents: int
    unavailable_reason: str | None
    window_ends_at: datetime | None = None


def _existing_quote(
    refund: CatalogV2Refund,
    *,
    window_ends_at: datetime | None = None,
) -> RefundQuote:
    if refund.status == "processed":
        status: Literal["quoted", "processed", "pending", "failed"] = "processed"
        reason = "already_refunded"
        eligible = False
    elif refund.status == "pending":
        status = "pending"
        reason = "refund_pending"
        eligible = False
    else:
        status = "failed"
        reason = None
        eligible = True
    return RefundQuote(
        status=status,
        eligible=eligible,
        gross_cents=refund.gross_cents,
        fee_cents=refund.fee_cents,
        deduction_cents=refund.deduction_cents,
        net_cents=refund.net_cents,
        unavailable_reason=reason,
        window_ends_at=window_ends_at,
    )


def _quoted(
    calculation: RefundCalculation,
    *,
    eligible: bool,
    reason: str | None,
    window_ends_at: datetime | None = None,
) -> RefundQuote:
    return RefundQuote(
        status="quoted",
        eligible=eligible,
        gross_cents=calculation.gross_cents,
        fee_cents=calculation.fee_cents,
        deduction_cents=calculation.tickets_deduction_cents,
        net_cents=calculation.net_cents,
        unavailable_reason=reason,
        window_ends_at=window_ends_at,
    )


def _zero_quote(reason: str, *, window_ends_at: datetime | None = None) -> RefundQuote:
    return RefundQuote(
        status="quoted",
        eligible=False,
        gross_cents=0,
        fee_cents=0,
        deduction_cents=0,
        net_cents=0,
        unavailable_reason=reason,
        window_ends_at=window_ends_at,
    )


def subscription_refund_quote(
    session: Session,
    user_id: uuid.UUID,
    subscription_id: uuid.UUID,
    *,
    refund_enabled: bool,
    now: datetime | None = None,
) -> RefundQuote:
    """Cotação da assinatura. Não cria ``catalog_v2_refunds``."""

    subscription = get_subscription(session, user_id, subscription_id)
    moment = ensure_utc(now or utcnow())
    existing = _refund_for(session, "subscription", subscription.id)
    if existing is not None:
        window_end = (
            refund_window_ends_at(subscription.paid_at)
            if subscription.paid_at is not None
            else None
        )
        return _existing_quote(existing, window_ends_at=window_end)
    window_end = (
        refund_window_ends_at(subscription.paid_at) if subscription.paid_at is not None else None
    )
    if not refund_enabled:
        if subscription.paid_at is None:
            return _zero_quote("refund_disabled")
        return _quoted(
            subscription_refund_calculation(session, subscription, now=moment),
            eligible=False,
            reason="refund_disabled",
            window_ends_at=window_end,
        )
    if subscription.paid_at is None:
        return _zero_quote("not_paid")
    if subscription.status in {"refunded", "cancelled", "expired"}:
        return _zero_quote("not_refundable", window_ends_at=window_end)
    calculation = subscription_refund_calculation(session, subscription, now=moment)
    if not within_refund_window(subscription.paid_at, moment):
        return _quoted(
            calculation,
            eligible=False,
            reason="refund_window_expired",
            window_ends_at=window_end,
        )
    return _quoted(calculation, eligible=True, reason=None, window_ends_at=window_end)


def season_pass_refund_quote(
    session: Session,
    user_id: uuid.UUID,
    season_pass_id: uuid.UUID,
    *,
    refund_enabled: bool,
    now: datetime | None = None,
) -> RefundQuote:
    """Cotação do passe. Não cria ``catalog_v2_refunds``."""

    season_pass = get_season_pass(session, user_id, season_pass_id)
    moment = ensure_utc(now or utcnow())
    existing = _refund_for(session, "season_pass", season_pass.id)
    if existing is not None:
        window_end = (
            refund_window_ends_at(season_pass.paid_at) if season_pass.paid_at is not None else None
        )
        return _existing_quote(existing, window_ends_at=window_end)
    window_end = (
        refund_window_ends_at(season_pass.paid_at) if season_pass.paid_at is not None else None
    )
    if not refund_enabled:
        if season_pass.paid_at is None:
            return _zero_quote("refund_disabled")
        return _quoted(
            season_pass_refund_calculation(session, season_pass, now=moment),
            eligible=False,
            reason="refund_disabled",
            window_ends_at=window_end,
        )
    if season_pass.paid_at is None:
        return _zero_quote("not_paid")
    if season_pass.status in {"refunded", "cancelled", "expired"}:
        return _zero_quote("not_refundable", window_ends_at=window_end)
    calculation = season_pass_refund_calculation(session, season_pass, now=moment)
    if not within_refund_window(season_pass.paid_at, moment):
        return _quoted(
            calculation,
            eligible=False,
            reason="refund_window_expired",
            window_ends_at=window_end,
        )
    return _quoted(calculation, eligible=True, reason=None, window_ends_at=window_end)


def _persist_refund(
    session: Session,
    refund: CatalogV2Refund,
) -> tuple[CatalogV2Refund, bool]:
    """Insere a linha; violação da unique devolve a linha concorrente.

    A checagem prévia é feita após o lock da compra. Ainda assim, duas
    requisições podem correr até o INSERT; o savepoint captura a unique e
    reaproveita a linha já gravada, sem segundo estorno.
    """

    try:
        with session.begin_nested():
            session.add(refund)
            session.flush()
        return refund, True
    except IntegrityError:
        existing = _refund_for(session, refund.kind, refund.reference_id)
        if existing is None:
            raise
        return existing, False


def _apply_provider_refund(
    session: Session,
    adapter: PspAdapter,
    *,
    payment_kind: str,
    reference_id: uuid.UUID,
    net_cents: int,
    refund: CatalogV2Refund,
) -> None:
    payment = payment_for(session, payment_kind, reference_id)
    if payment is None or payment.paid_at is None:
        raise CatalogV2PaymentRequired("cobrança paga não encontrada")
    if net_cents > payment.amount_cents:
        raise CatalogV2RefundNotAllowed("reembolso acima do valor pago")
    if net_cents > 0:
        result = adapter.refund(
            provider_order_id=payment.provider_order_id or "",
            provider_payment_id=payment.provider_payment_id,
            amount_cents=net_cents,
        )
        refund.provider_reference = result.refund_id
        normalized = result.status.lower()
        if normalized in {"processed", "approved", "refunded", "succeeded"}:
            refund.status = "processed"
        elif normalized in {"processing", "in_process", "pending", "queued"}:
            refund.status = "pending"
        else:
            refund.status = "failed"
    else:
        refund.status = "processed"
    refund.processed_at = utcnow() if refund.status == "processed" else None


def _refund_audit(
    session: Session,
    *,
    user_id: uuid.UUID,
    kind: str,
    reference_id: uuid.UUID,
    refund: CatalogV2Refund,
    payment_method: str,
    installments: int,
    consent_ip_hash: str | None,
    action_suffix: str = "refund",
    unavailable_reason: str | None = None,
) -> None:
    record_audit(
        session,
        actor_user_id=user_id,
        action=f"catalog_v2.{kind}.{action_suffix}",
        resource_type=kind,
        resource_id=reference_id,
        reason=refund.reason,
        ip_hash=consent_ip_hash,
        details={
            "refund_id": str(refund.id),
            "refund_status": refund.status,
            "gross_cents": refund.gross_cents,
            "fee_cents": refund.fee_cents,
            "deduction_cents": refund.deduction_cents,
            "net_cents": refund.net_cents,
            "payment_method": payment_method,
            "installments": installments,
            "consent": True,
            "consent_ip_hash": consent_ip_hash,
            "unavailable_reason": unavailable_reason,
        },
    )


def _finalize_subscription_refund(
    session: Session,
    subscription: CatalogV2Subscription,
    refund: CatalogV2Refund,
    moment: datetime,
) -> None:
    subscription.status = "refunded"
    subscription.refunded_at = subscription.refunded_at or moment
    for cycle in cycles_for(session, subscription.id):
        if cycle.status in {"scheduled", "delivered"}:
            cycle.status = "cancelled"
            cycle.closed_at = moment
            _revoke_ticket_lot(session, CYCLE_REF, cycle.id, moment)
    if refund.net_cents > 0:
        post_catalog_v2_refund(
            session,
            reference_id=subscription.id,
            ref_type=SUBSCRIPTION_REF,
            amount_cents=refund.net_cents,
            now=moment,
        )
    _record_catalog_refund(
        session,
        user_id=subscription.user_id,
        ref_type=SUBSCRIPTION_REF,
        reference_id=subscription.id,
        amount_cents=refund.net_cents,
        reason=refund.reason or "refund",
        payment_method=subscription.payment_method,
        plan_code=subscription.plan_code,
        cycle_months=1,
        occurred_at=moment,
    )


def _finalize_season_pass_refund(
    session: Session,
    season_pass: CatalogV2SeasonPass,
    refund: CatalogV2Refund,
    moment: datetime,
) -> None:
    season_pass.status = "refunded"
    season_pass.refunded_at = season_pass.refunded_at or moment
    delivery = delivery_for(session, season_pass.id)
    if delivery is not None and delivery.status != "cancelled":
        delivery.status = "cancelled"
        _revoke_ticket_lot(session, PASS_DELIVERY_REF, delivery.id, moment)
    if refund.net_cents > 0:
        post_catalog_v2_refund(
            session,
            reference_id=season_pass.id,
            ref_type=SEASON_PASS_REF,
            amount_cents=refund.net_cents,
            now=moment,
        )
    product = session.get(CatalogV2Product, season_pass.product_id)
    _record_catalog_refund(
        session,
        user_id=season_pass.user_id,
        ref_type=SEASON_PASS_REF,
        reference_id=season_pass.id,
        amount_cents=refund.net_cents,
        reason=refund.reason or "refund",
        payment_method=season_pass.payment_method,
        plan_code=product.code if product is not None else "passe_temporada",
        cycle_months=PASS_MONTHS,
        occurred_at=moment,
    )


def _raise_for_existing_status(
    session: Session,
    *,
    user_id: uuid.UUID,
    kind: str,
    reference_id: uuid.UUID,
    refund: CatalogV2Refund,
    payment_method: str,
    installments: int,
    consent_ip_hash: str | None,
) -> None:
    if refund.status == "pending":
        _refund_audit(
            session,
            user_id=user_id,
            kind=kind,
            reference_id=reference_id,
            refund=refund,
            payment_method=payment_method,
            installments=installments,
            consent_ip_hash=consent_ip_hash,
            action_suffix="refund_blocked",
            unavailable_reason="refund_pending",
        )
        raise CatalogV2RefundPending("refund_pending")
    _refund_audit(
        session,
        user_id=user_id,
        kind=kind,
        reference_id=reference_id,
        refund=refund,
        payment_method=payment_method,
        installments=installments,
        consent_ip_hash=consent_ip_hash,
        action_suffix="refund_blocked",
        unavailable_reason="refund_failed",
    )
    raise CatalogV2RefundFailed("refund_failed")


def refund_subscription(
    session: Session,
    user_id: uuid.UUID,
    subscription_id: uuid.UUID,
    *,
    adapter: PspAdapter,
    reason: str,
    now: datetime | None = None,
    consent_ip_hash: str | None = None,
) -> CatalogV2Refund:
    """Reembolso proporcional aos tickets não usados do ciclo corrente.

    Um estorno ``failed`` é tentado de novo na MESMA linha, com os valores
    congelados. Um estorno ``pending`` responde 409 e é auditado; não existe
    reconciliação automática nesta fase — a limitação é deliberada.
    """

    get_subscription(session, user_id, subscription_id)
    subscription = _lock_subscription(session, subscription_id)
    if subscription.user_id != user_id:
        raise CatalogV2NotFound("assinatura inexistente")

    moment = ensure_utc(now or utcnow())
    existing = _refund_for(session, "subscription", subscription.id)
    if existing is not None:
        if existing.status == "processed":
            return existing
        if existing.status == "failed":
            _refund_audit(
                session,
                user_id=user_id,
                kind="subscription",
                reference_id=subscription.id,
                refund=existing,
                payment_method=subscription.payment_method,
                installments=subscription.installments,
                consent_ip_hash=consent_ip_hash,
                action_suffix="refund_retry",
            )
            _apply_provider_refund(
                session,
                adapter,
                payment_kind=SUBSCRIPTION_REF,
                reference_id=subscription.id,
                net_cents=existing.net_cents,
                refund=existing,
            )
            if existing.status == "processed":
                _finalize_subscription_refund(session, subscription, existing, moment)
            else:
                _raise_for_existing_status(
                    session,
                    user_id=user_id,
                    kind="subscription",
                    reference_id=subscription.id,
                    refund=existing,
                    payment_method=subscription.payment_method,
                    installments=subscription.installments,
                    consent_ip_hash=consent_ip_hash,
                )
            session.flush()
            return existing
        _raise_for_existing_status(
            session,
            user_id=user_id,
            kind="subscription",
            reference_id=subscription.id,
            refund=existing,
            payment_method=subscription.payment_method,
            installments=subscription.installments,
            consent_ip_hash=consent_ip_hash,
        )
        return existing

    if subscription.paid_at is None:
        raise CatalogV2PaymentRequired("assinatura ainda não paga")

    if not within_refund_window(subscription.paid_at, moment):
        raise CatalogV2RefundNotAllowed("refund_window_expired")

    calculation = subscription_refund_calculation(session, subscription)
    refund = CatalogV2Refund(
        kind="subscription",
        reference_id=subscription.id,
        user_id=user_id,
        gross_cents=calculation.gross_cents,
        fee_cents=calculation.fee_cents,
        deduction_cents=calculation.tickets_deduction_cents,
        net_cents=calculation.net_cents,
        reason=reason,
        consent_ip_hash=consent_ip_hash or request_context.current_ip_hash(),
        status="pending",
    )
    refund, created = _persist_refund(session, refund)
    if not created:
        if refund.status == "processed":
            return refund
        if refund.status == "failed":
            _apply_provider_refund(
                session,
                adapter,
                payment_kind=SUBSCRIPTION_REF,
                reference_id=subscription.id,
                net_cents=refund.net_cents,
                refund=refund,
            )
            if refund.status == "processed":
                _finalize_subscription_refund(session, subscription, refund, moment)
                _refund_audit(
                    session,
                    user_id=user_id,
                    kind="subscription",
                    reference_id=subscription.id,
                    refund=refund,
                    payment_method=subscription.payment_method,
                    installments=subscription.installments,
                    consent_ip_hash=consent_ip_hash,
                )
                session.flush()
                return refund
        _raise_for_existing_status(
            session,
            user_id=user_id,
            kind="subscription",
            reference_id=subscription.id,
            refund=refund,
            payment_method=subscription.payment_method,
            installments=subscription.installments,
            consent_ip_hash=consent_ip_hash,
        )

    _apply_provider_refund(
        session,
        adapter,
        payment_kind=SUBSCRIPTION_REF,
        reference_id=subscription.id,
        net_cents=refund.net_cents,
        refund=refund,
    )
    if refund.status == "processed":
        _finalize_subscription_refund(session, subscription, refund, moment)
    _refund_audit(
        session,
        user_id=user_id,
        kind="subscription",
        reference_id=subscription.id,
        refund=refund,
        payment_method=subscription.payment_method,
        installments=subscription.installments,
        consent_ip_hash=consent_ip_hash,
    )
    session.flush()
    return refund


def _months_elapsed(start: datetime, now: datetime) -> int:
    months = (now.year - start.year) * 12 + (now.month - start.month)
    if now.day < start.day:
        months -= 1
    return max(0, min(PASS_MONTHS, months))


def refund_season_pass(
    session: Session,
    user_id: uuid.UUID,
    season_pass_id: uuid.UUID,
    *,
    adapter: PspAdapter,
    reason: str,
    now: datetime | None = None,
    consent_ip_hash: str | None = None,
) -> CatalogV2Refund:
    """Reembolso do passe por meses não usados e tickets resgatados.

    Repetição reutiliza a linha única. ``failed`` é retentado com os valores
    congelados; ``pending`` vira 409 auditado, sem reconciliação automática.
    """

    get_season_pass(session, user_id, season_pass_id)
    season_pass = _lock_season_pass(session, season_pass_id)
    if season_pass.user_id != user_id:
        raise CatalogV2NotFound("passe inexistente")

    moment = ensure_utc(now or utcnow())
    existing = _refund_for(session, "season_pass", season_pass.id)
    if existing is not None:
        if existing.status == "processed":
            return existing
        if existing.status == "failed":
            _refund_audit(
                session,
                user_id=user_id,
                kind="season_pass",
                reference_id=season_pass.id,
                refund=existing,
                payment_method=season_pass.payment_method,
                installments=season_pass.installments,
                consent_ip_hash=consent_ip_hash,
                action_suffix="refund_retry",
            )
            _apply_provider_refund(
                session,
                adapter,
                payment_kind=SEASON_PASS_REF,
                reference_id=season_pass.id,
                net_cents=existing.net_cents,
                refund=existing,
            )
            if existing.status == "processed":
                _finalize_season_pass_refund(session, season_pass, existing, moment)
            else:
                _raise_for_existing_status(
                    session,
                    user_id=user_id,
                    kind="season_pass",
                    reference_id=season_pass.id,
                    refund=existing,
                    payment_method=season_pass.payment_method,
                    installments=season_pass.installments,
                    consent_ip_hash=consent_ip_hash,
                )
            session.flush()
            return existing
        _raise_for_existing_status(
            session,
            user_id=user_id,
            kind="season_pass",
            reference_id=season_pass.id,
            refund=existing,
            payment_method=season_pass.payment_method,
            installments=season_pass.installments,
            consent_ip_hash=consent_ip_hash,
        )
        return existing

    if season_pass.paid_at is None:
        raise CatalogV2PaymentRequired("passe ainda não pago")

    if not within_refund_window(season_pass.paid_at, moment):
        raise CatalogV2RefundNotAllowed("refund_window_expired")

    calculation = season_pass_refund_calculation(session, season_pass)
    refund = CatalogV2Refund(
        kind="season_pass",
        reference_id=season_pass.id,
        user_id=user_id,
        gross_cents=calculation.gross_cents,
        fee_cents=calculation.fee_cents,
        deduction_cents=calculation.tickets_deduction_cents,
        net_cents=calculation.net_cents,
        reason=reason,
        consent_ip_hash=consent_ip_hash or request_context.current_ip_hash(),
        status="pending",
    )
    refund, created = _persist_refund(session, refund)
    if not created:
        if refund.status == "processed":
            return refund
        if refund.status == "failed":
            _apply_provider_refund(
                session,
                adapter,
                payment_kind=SEASON_PASS_REF,
                reference_id=season_pass.id,
                net_cents=refund.net_cents,
                refund=refund,
            )
            if refund.status == "processed":
                _finalize_season_pass_refund(session, season_pass, refund, moment)
                _refund_audit(
                    session,
                    user_id=user_id,
                    kind="season_pass",
                    reference_id=season_pass.id,
                    refund=refund,
                    payment_method=season_pass.payment_method,
                    installments=season_pass.installments,
                    consent_ip_hash=consent_ip_hash,
                )
                session.flush()
                return refund
        _raise_for_existing_status(
            session,
            user_id=user_id,
            kind="season_pass",
            reference_id=season_pass.id,
            refund=refund,
            payment_method=season_pass.payment_method,
            installments=season_pass.installments,
            consent_ip_hash=consent_ip_hash,
        )

    _apply_provider_refund(
        session,
        adapter,
        payment_kind=SEASON_PASS_REF,
        reference_id=season_pass.id,
        net_cents=refund.net_cents,
        refund=refund,
    )
    if refund.status == "processed":
        _finalize_season_pass_refund(session, season_pass, refund, moment)
    _refund_audit(
        session,
        user_id=user_id,
        kind="season_pass",
        reference_id=season_pass.id,
        refund=refund,
        payment_method=season_pass.payment_method,
        installments=season_pass.installments,
        consent_ip_hash=consent_ip_hash,
    )
    session.flush()
    return refund


def installments_for(amount_cents: int, installments: int) -> list[int]:
    """Distribuição de parcelas para o contrato de resposta."""

    try:
        return split_installments(amount_cents, installments)
    except (ValueError, CatalogV2InvalidPayment):
        return [amount_cents]


__all__ = [
    "CYCLE_REF",
    "PASS_DELIVERY_REF",
    "REFUND_REF",
    "SEASON_PASS_REF",
    "SUBSCRIPTION_REF",
    "RefundQuote",
    "TicketUsage",
    "activate_catalog_season_pass",
    "activate_catalog_subscription",
    "active_season_pass",
    "active_subscription",
    "create_season_pass",
    "create_subscription",
    "current_season_pass",
    "current_subscription",
    "cycles_for",
    "delivery_for",
    "get_season_pass",
    "get_subscription",
    "installments_for",
    "refund_season_pass",
    "refund_subscription",
    "revoke_catalog_season_pass",
    "revoke_catalog_subscription",
    "season_pass_refund_calculation",
    "season_pass_refund_quote",
    "season_pass_usage",
    "simulate_season_pass_payment",
    "subscription_refund_calculation",
    "subscription_refund_quote",
    "subscription_usage",
]
