"""Catálogo v2 do jogador: preços, assinatura e passe (ADR 0079 P1).

Todos os endpoints ficam atrás de ``settings.catalog_v2_enabled``, exceto o
fluxo do Passe de Elite, que também pode ser aberto sozinho por
``settings.season_pass_purchase_enabled`` no beta. Com as duas flags desligadas
a superfície responde 404 (nunca 403): a rota não existe para o app.
O piloto ``/me/pass`` permanece intacto.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.api.v1.request_context import request_ip_hash, request_user_agent_hash
from app.core.config import Settings, get_settings
from app.core.text import FreeText
from app.infrastructure.database.dependency import get_session
from app.modules.catalog_v2.checkout import (
    SEASON_PASS_REF,
    SUBSCRIPTION_REF,
    RefundQuote,
    create_season_pass,
    create_subscription,
    current_season_pass,
    current_subscription,
    cycles_for,
    delivery_for,
    get_season_pass,
    get_subscription,
    installments_for,
    refund_season_pass,
    refund_subscription,
    season_pass_refund_quote,
    season_pass_usage,
    simulate_season_pass_payment,
    subscription_refund_quote,
)
from app.modules.catalog_v2.errors import (
    CatalogV2AlreadyActive,
    CatalogV2Conflict,
    CatalogV2Disabled,
    CatalogV2InvalidPayment,
    CatalogV2NotFound,
    CatalogV2PaymentRequired,
    CatalogV2PriceNotFound,
    CatalogV2ProductNotFound,
    CatalogV2ReceiptUnavailable,
    CatalogV2RefundDisabled,
    CatalogV2RefundFailed,
    CatalogV2RefundNotAllowed,
    CatalogV2RefundPending,
)
from app.modules.catalog_v2.models import (
    CatalogV2Product,
    CatalogV2ProductEntitlement,
    CatalogV2Refund,
    CatalogV2SeasonPass,
    CatalogV2Subscription,
    CatalogV2SubscriptionCycle,
)
from app.modules.catalog_v2.seed import list_active_products
from app.modules.catalog_v2.service import (
    ensure_catalog_v2_enabled,
    ensure_season_pass_purchase_enabled,
    quote_for_product,
)
from app.modules.idempotency import service as idempotency
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.legal import service as legal_service
from app.modules.payments.adapter import PspAdapter, PspError
from app.modules.payments.dependency import get_psp_adapter
from app.modules.payments.models import PurchasePayment
from app.modules.payments.purchase import (
    PayerEmailRequired,
    PurchasePaymentError,
    PurchasePaymentMismatch,
    PurchasePaymentNotFound,
    open_card_charge,
    open_charge,
    payment_for,
    sync_charge,
)

router = APIRouter(prefix="/me/catalog", tags=["catalog-v2"])

CATALOG_CONTRACT_VERSION = 1
DEFAULT_SEASON_PASS_CODE = "passe_temporada"


class CatalogPixView(BaseModel):
    qr_code: str | None
    copy_paste: str | None
    expires_at: datetime | None


class CatalogPaymentView(BaseModel):
    status: str
    amount_cents: int
    pix: CatalogPixView | None
    checkout_url: str | None


class CatalogCycleView(BaseModel):
    month_index: int
    tickets: int
    period: str
    starts_at: datetime
    ends_at: datetime
    status: str
    delivered_at: datetime | None


class CatalogSubscriptionView(BaseModel):
    id: UUID
    plan_code: str
    plan_label: str
    status: str
    tickets_per_month: int
    amount_cents: int
    payment_method: str
    installments: int
    starts_at: datetime | None
    ends_at: datetime | None
    paid_at: datetime | None
    cycles: list[CatalogCycleView]


class CatalogSeasonPassView(BaseModel):
    id: UUID
    status: str
    tickets_included: int
    tickets_granted: int
    tickets_redeemed: int
    amount_cents: int
    payment_method: str
    installments: int
    starts_at: datetime | None
    ends_at: datetime | None
    paid_at: datetime | None


class CatalogSubscriptionResponse(BaseModel):
    subscription: CatalogSubscriptionView
    payment: CatalogPaymentView | None


class CatalogSeasonPassResponse(BaseModel):
    season_pass: CatalogSeasonPassView
    payment: CatalogPaymentView | None


class CatalogPlanView(BaseModel):
    code: str
    label: str
    tickets_per_month: int
    months: int
    pix_cents: int
    card_1x_cents: int
    entitlements: list[str]


class CatalogSeasonPassProductView(BaseModel):
    code: str
    label: str
    months: int
    tickets_included: int
    pix_cents: int
    card_1x_cents: int
    card_3x_cents: int
    card_3x_installments_cents: list[int]
    entitlements: list[str]


class CatalogPixMethods(BaseModel):
    installments: list[int]


class CatalogCardMethods(BaseModel):
    subscription: list[int]
    season_pass: list[int]


class CatalogPaymentMethodsView(BaseModel):
    pix: CatalogPixMethods
    card: CatalogCardMethods


class CatalogResponse(BaseModel):
    catalog_version: int
    plans: list[CatalogPlanView]
    season_pass: CatalogSeasonPassProductView
    payment_methods: CatalogPaymentMethodsView
    refund_enabled: bool
    current_subscription: CatalogSubscriptionView | None
    current_season_pass: CatalogSeasonPassView | None


class CatalogSubscriptionRequest(BaseModel):
    plan_code: str = Field(min_length=1, max_length=32)
    payment_method: Literal["pix", "card"] = "pix"
    installments: int = Field(default=1, ge=1, le=6)
    terms_version_id: UUID | None = None


class CatalogSeasonPassRequest(BaseModel):
    product_code: str = Field(default=DEFAULT_SEASON_PASS_CODE, min_length=1, max_length=32)
    payment_method: Literal["pix", "card"] = "pix"
    installments: int = Field(default=1, ge=1, le=6)
    terms_version_id: UUID | None = None


class ReceiptView(BaseModel):
    """Comprovante interno; não é documento fiscal."""

    receipt_id: UUID
    issued_at: datetime
    status: str
    product_code: str
    product_label: str
    tickets: int
    amount_cents: int
    unit_amount_cents: int
    payment_method: str
    installments: int
    provider: str | None
    paid_at: datetime


class RefundRequest(BaseModel):
    reason: FreeText = Field(min_length=3, max_length=200)
    confirm: bool


class RefundView(BaseModel):
    status: str
    refunded_at: datetime
    gross_cents: int
    fee_cents: int
    deduction_cents: int
    net_cents: int


class RefundQuoteView(BaseModel):
    status: Literal["quoted", "processed", "pending", "failed"]
    eligible: bool
    refund_enabled: bool
    gross_cents: int
    fee_cents: int
    deduction_cents: int
    net_cents: int
    unavailable_reason: str | None
    window_ends_at: datetime | None


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail={"code": "not_found"})


def _handle(exc: Exception) -> HTTPException:
    if isinstance(exc, (CatalogV2Disabled, CatalogV2NotFound)):
        return _not_found()
    if isinstance(exc, (CatalogV2ProductNotFound, CatalogV2PriceNotFound)):
        return _not_found()
    if isinstance(exc, idempotency.IdempotencyConflict):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "idempotency_conflict"}
        )
    if isinstance(exc, idempotency.IdempotencyInProgress):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "idempotency_in_progress"}
        )
    if isinstance(exc, CatalogV2InvalidPayment):
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid_payment"},
        )
    if isinstance(exc, CatalogV2AlreadyActive):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "already_active"},
        )
    if isinstance(exc, CatalogV2PaymentRequired):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "payment_required"}
        )
    if isinstance(exc, CatalogV2ReceiptUnavailable):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "receipt_not_available"},
        )
    if isinstance(exc, CatalogV2RefundDisabled):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "refund_disabled"}
        )
    if isinstance(exc, CatalogV2RefundPending):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "refund_pending"}
        )
    if isinstance(exc, CatalogV2RefundFailed):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"code": "refund_failed"})
    if isinstance(exc, CatalogV2RefundNotAllowed):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "refund_not_allowed"}
        )
    if isinstance(exc, CatalogV2Conflict):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"code": "conflict"})
    if isinstance(exc, (PurchasePaymentNotFound, PurchasePaymentMismatch)):
        return _not_found()
    if isinstance(exc, PayerEmailRequired):
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "payer_email_required"},
        )
    if isinstance(exc, legal_service.TermsNotApproved):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "terms_not_approved"},
        )
    if isinstance(exc, legal_service.TermsNotAccepted):
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "terms_not_accepted"},
        )
    if isinstance(exc, PspError):
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "psp_unavailable"},
        )
    if isinstance(exc, PurchasePaymentError):
        code = exc.args[0] if exc.args and isinstance(exc.args[0], str) else "payment_error"
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"code": code})
    if isinstance(exc, HTTPException):
        return exc
    raise exc


def _payment_status(payment: PurchasePayment) -> str:
    if payment.paid_at is not None:
        return "paid"
    provider = (payment.provider_status or "").lower()
    if provider in {"approved", "processed", "paid"}:
        return "paid"
    if provider in {"refunded", "charged_back"}:
        return "refunded"
    if provider in {"failed", "canceled", "cancelled"}:
        return "failed"
    if provider == "expired":
        return "expired"
    return "pending"


def _payment_view(payment: PurchasePayment | None) -> CatalogPaymentView | None:
    if payment is None:
        return None
    pix = None
    if payment.qr_code or payment.qr_code_base64:
        pix = CatalogPixView(
            qr_code=payment.qr_code,
            copy_paste=payment.qr_code,
            expires_at=payment.expires_at,
        )
    return CatalogPaymentView(
        status=_payment_status(payment),
        amount_cents=payment.amount_cents,
        pix=pix,
        checkout_url=payment.checkout_url,
    )


def _entitlements(session: Session, product_id: UUID) -> list[str]:
    return list(
        session.scalars(
            select(CatalogV2ProductEntitlement.entitlement_key)
            .where(CatalogV2ProductEntitlement.product_id == product_id)
            .order_by(CatalogV2ProductEntitlement.entitlement_key.asc())
        ).all()
    )


def _product_label(session: Session, code: str) -> str:
    for product in list_active_products(session):
        if product.code == code:
            return product.label
    return code


def _cycle_view(cycle: CatalogV2SubscriptionCycle) -> CatalogCycleView:
    return CatalogCycleView(
        month_index=cycle.month_index,
        tickets=cycle.tickets,
        period=cycle.period,
        starts_at=cycle.starts_at,
        ends_at=cycle.ends_at,
        status=cycle.status,
        delivered_at=cycle.delivered_at,
    )


def _subscription_view(
    session: Session, subscription: CatalogV2Subscription
) -> CatalogSubscriptionView:
    return CatalogSubscriptionView(
        id=subscription.id,
        plan_code=subscription.plan_code,
        plan_label=_product_label(session, subscription.plan_code),
        status=subscription.status,
        tickets_per_month=subscription.tickets_per_month,
        amount_cents=subscription.amount_cents,
        payment_method=subscription.payment_method,
        installments=subscription.installments,
        starts_at=subscription.starts_at,
        ends_at=subscription.ends_at,
        paid_at=subscription.paid_at,
        cycles=[_cycle_view(cycle) for cycle in cycles_for(session, subscription.id)],
    )


def _season_pass_view(session: Session, season_pass: CatalogV2SeasonPass) -> CatalogSeasonPassView:
    usage = season_pass_usage(session, season_pass)
    delivery = delivery_for(session, season_pass.id)
    product = session.get(CatalogV2Product, season_pass.product_id)
    tickets_included = (
        int(product.tickets_included or 0)
        if product is not None and product.tickets_included is not None
        else (delivery.tickets if delivery is not None else season_pass.tickets_granted)
    )
    return CatalogSeasonPassView(
        id=season_pass.id,
        status=season_pass.status,
        tickets_included=tickets_included,
        tickets_granted=season_pass.tickets_granted or usage.grant,
        tickets_redeemed=usage.redeemed,
        amount_cents=season_pass.amount_cents,
        payment_method=season_pass.payment_method,
        installments=season_pass.installments,
        starts_at=season_pass.starts_at,
        ends_at=season_pass.ends_at,
        paid_at=season_pass.paid_at,
    )


def _guard(settings: Settings) -> None:
    """A flag desligada torna a rota inexistente (404), nunca 403."""

    try:
        ensure_catalog_v2_enabled(settings)
    except CatalogV2Disabled:
        raise _not_found() from None


def _guard_season_pass(settings: Settings) -> None:
    """Só o fluxo do Passe de Elite; tickets/quadras continuam fechados."""

    try:
        ensure_season_pass_purchase_enabled(settings)
    except CatalogV2Disabled:
        raise _not_found() from None


def _catalog_payload(session: Session, settings: Settings, user_id: UUID) -> CatalogResponse:
    plans: list[CatalogPlanView] = []
    season_pass: CatalogSeasonPassProductView | None = None
    for product in list_active_products(session):
        entitlements = _entitlements(session, product.id)
        if product.kind == "subscription" and product.tickets_per_month:
            pix = quote_for_product(
                session,
                product_code=product.code,
                payment_method="pix",
                installments=1,
            )
            card = quote_for_product(
                session,
                product_code=product.code,
                payment_method="card",
                installments=1,
            )
            plans.append(
                CatalogPlanView(
                    code=product.code,
                    label=product.label,
                    tickets_per_month=product.tickets_per_month,
                    months=product.months,
                    pix_cents=pix.amount_cents,
                    card_1x_cents=card.amount_cents,
                    entitlements=entitlements,
                )
            )
        elif product.kind == "season_pass" and product.tickets_included is not None:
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
            season_pass = CatalogSeasonPassProductView(
                code=product.code,
                label=product.label,
                months=product.months,
                tickets_included=product.tickets_included,
                pix_cents=pix.amount_cents,
                card_1x_cents=card_1x.amount_cents,
                card_3x_cents=card_3x.amount_cents,
                card_3x_installments_cents=installments_for(card_3x.amount_cents, 3),
                entitlements=entitlements,
            )
    if season_pass is None:
        raise CatalogV2ProductNotFound(DEFAULT_SEASON_PASS_CODE)

    subscription = current_subscription(session, user_id)
    pass_row = current_season_pass(session, user_id)
    return CatalogResponse(
        catalog_version=CATALOG_CONTRACT_VERSION,
        plans=plans,
        season_pass=season_pass,
        payment_methods=CatalogPaymentMethodsView(
            pix=CatalogPixMethods(installments=[1]),
            card=CatalogCardMethods(subscription=[1], season_pass=[1, 3]),
        ),
        refund_enabled=settings.catalog_v2_refund_enabled,
        current_subscription=(
            None if subscription is None else _subscription_view(session, subscription)
        ),
        current_season_pass=None if pass_row is None else _season_pass_view(session, pass_row),
    )


def _idempotency_key(raw: str | None) -> str | None:
    if raw is None:
        return None
    key = raw.strip()
    if not key or len(key) > 120:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid_idempotency_key"},
        )
    return key


def _require_terms(
    session: Session,
    *,
    request: Request,
    settings: Settings,
    user_id: UUID,
    terms_version_id: UUID | None,
) -> None:
    ip_hash = request_ip_hash(request, settings)
    if ip_hash is None and legal_service.latest_approved(session) is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "terms_context_unavailable"},
        )
    legal_service.require_purchase_acceptance(
        session,
        user_id=user_id,
        terms_version_id=terms_version_id,
        ip_hash=ip_hash or "",
        user_agent_hash=request_user_agent_hash(request),
        context="catalog_v2_purchase",
    )


@router.get("", response_model=CatalogResponse)
def read_catalog(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CatalogResponse:
    """Catálogo ativo com preços do banco; o app não calcula nem envia preço."""

    _guard(settings)
    try:
        return _catalog_payload(session, settings, current.user_id)
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None


@router.post(
    "/subscriptions",
    response_model=CatalogSubscriptionResponse,
    status_code=status.HTTP_201_CREATED,
)
def subscribe(
    payload: CatalogSubscriptionRequest,
    request: Request,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
    settings: Annotated[Settings, Depends(get_settings)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> CatalogSubscriptionResponse | JSONResponse:
    """Cria assinatura pendente e abre Pix ou preference de cartão."""

    _guard(settings)
    key = _idempotency_key(idempotency_key)
    scope = f"me.catalog.subscriptions:{current.user_id}"
    request_hash = idempotency.payload_hash(
        {
            "plan_code": payload.plan_code,
            "payment_method": payload.payment_method,
            "installments": payload.installments,
            "terms_version_id": (
                str(payload.terms_version_id) if payload.terms_version_id is not None else None
            ),
        }
    )
    try:
        stored = (
            idempotency.begin(session, scope=scope, key=key, request_hash=request_hash)
            if key is not None
            else None
        )
        if stored is not None:
            return JSONResponse(status_code=stored.status_code, content=stored.body)
        _require_terms(
            session,
            request=request,
            settings=settings,
            user_id=current.user_id,
            terms_version_id=payload.terms_version_id,
        )
        subscription = create_subscription(
            session,
            current.user_id,
            plan_code=payload.plan_code,
            payment_method=payload.payment_method,
            installments=payload.installments,
        )
        description = f"JOGA · {_product_label(session, subscription.plan_code)} · mês"
        if payload.payment_method == "pix":
            open_charge(
                session,
                adapter,
                kind=SUBSCRIPTION_REF,
                reference_id=subscription.id,
                user_id=current.user_id,
                amount_cents=subscription.amount_cents,
                description=description,
            )
        else:
            open_card_charge(
                session,
                adapter,
                kind=SUBSCRIPTION_REF,
                reference_id=subscription.id,
                user_id=current.user_id,
                amount_cents=subscription.amount_cents,
                description=description,
                installments_max=1,
                back_url=settings.catalog_v2_card_back_url,
            )
        view = CatalogSubscriptionResponse(
            subscription=_subscription_view(session, subscription),
            payment=_payment_view(payment_for(session, SUBSCRIPTION_REF, subscription.id)),
        )
        if key is not None:
            idempotency.finish(
                session,
                scope=scope,
                key=key,
                status_code=status.HTTP_201_CREATED,
                body=view.model_dump(mode="json"),
            )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return view


@router.get("/subscriptions/{subscription_id}", response_model=CatalogSubscriptionResponse)
def read_subscription(
    subscription_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CatalogSubscriptionResponse:
    _guard(settings)
    try:
        subscription = get_subscription(session, current.user_id, subscription_id)
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None
    return CatalogSubscriptionResponse(
        subscription=_subscription_view(session, subscription),
        payment=_payment_view(payment_for(session, SUBSCRIPTION_REF, subscription.id)),
    )


@router.get(
    "/subscriptions/{subscription_id}/refund/quote",
    response_model=RefundQuoteView,
)
def quote_subscription_refund(
    subscription_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> RefundQuoteView:
    """Cotação sem efeitos; usa o mesmo cálculo do POST de reembolso."""

    _guard(settings)
    try:
        quote = subscription_refund_quote(
            session,
            current.user_id,
            subscription_id,
            refund_enabled=settings.catalog_v2_refund_enabled,
        )
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None
    return _quote_view(quote, settings.catalog_v2_refund_enabled)


@router.post(
    "/subscriptions/{subscription_id}/sync",
    response_model=CatalogSubscriptionResponse,
)
def sync_subscription(
    subscription_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CatalogSubscriptionResponse:
    """Consulta o PSP; Pix pago ativa a assinatura e entrega o ciclo uma vez."""

    _guard(settings)
    try:
        subscription = get_subscription(session, current.user_id, subscription_id)
        payment = payment_for(session, SUBSCRIPTION_REF, subscription.id)
        if payment is None:
            raise PurchasePaymentNotFound
        sync_charge(session, adapter, payment)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    session.refresh(subscription)
    return CatalogSubscriptionResponse(
        subscription=_subscription_view(session, subscription),
        payment=_payment_view(payment_for(session, SUBSCRIPTION_REF, subscription.id)),
    )


@router.get(
    "/subscriptions/{subscription_id}/receipt",
    response_model=ReceiptView,
)
def read_subscription_receipt(
    subscription_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ReceiptView:
    _guard(settings)
    try:
        subscription = get_subscription(session, current.user_id, subscription_id)
        payment = payment_for(session, SUBSCRIPTION_REF, subscription.id)
        if payment is None:
            raise PurchasePaymentNotFound
        if subscription.paid_at is None and payment.paid_at is None:
            raise CatalogV2ReceiptUnavailable
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None
    paid_at = subscription.paid_at or payment.paid_at
    assert paid_at is not None
    tickets = subscription.tickets_per_month
    unit = subscription.amount_cents // max(1, tickets)
    return ReceiptView(
        receipt_id=payment.id,
        issued_at=paid_at,
        status="paid",
        product_code=subscription.plan_code,
        product_label=_product_label(session, subscription.plan_code),
        tickets=tickets,
        amount_cents=payment.amount_cents,
        unit_amount_cents=unit,
        payment_method=subscription.payment_method,
        installments=subscription.installments,
        provider=payment.provider,
        paid_at=paid_at,
    )


@router.post(
    "/subscriptions/{subscription_id}/refund",
    response_model=RefundView,
)
def refund_subscription_endpoint(
    subscription_id: UUID,
    payload: RefundRequest,
    request: Request,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> RefundView:
    _guard(settings)
    if not settings.catalog_v2_refund_enabled:
        raise _handle(CatalogV2RefundDisabled("refund_disabled"))
    if not payload.confirm:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "confirmation_required"},
        )
    try:
        refund = refund_subscription(
            session,
            current.user_id,
            subscription_id,
            adapter=adapter,
            reason=payload.reason,
            consent_ip_hash=request_ip_hash(request, settings),
        )
        session.commit()
    except (CatalogV2RefundPending, CatalogV2RefundFailed) as exc:
        # A auditoria do bloqueio/retentativa precisa sobreviver ao 409.
        session.commit()
        raise _handle(exc) from None
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return _refund_view(refund)


@router.post(
    "/season-passes",
    response_model=CatalogSeasonPassResponse,
    status_code=status.HTTP_201_CREATED,
)
def buy_season_pass(
    payload: CatalogSeasonPassRequest,
    request: Request,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
    settings: Annotated[Settings, Depends(get_settings)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> CatalogSeasonPassResponse | JSONResponse:
    """Cria o passe pendente; Pix à vista, cartão 1x ou 3x."""

    _guard_season_pass(settings)
    key = _idempotency_key(idempotency_key)
    scope = f"me.catalog.season_passes:{current.user_id}"
    request_hash = idempotency.payload_hash(
        {
            "product_code": payload.product_code,
            "payment_method": payload.payment_method,
            "installments": payload.installments,
            "terms_version_id": (
                str(payload.terms_version_id) if payload.terms_version_id is not None else None
            ),
        }
    )
    try:
        stored = (
            idempotency.begin(session, scope=scope, key=key, request_hash=request_hash)
            if key is not None
            else None
        )
        if stored is not None:
            return JSONResponse(status_code=stored.status_code, content=stored.body)
        _require_terms(
            session,
            request=request,
            settings=settings,
            user_id=current.user_id,
            terms_version_id=payload.terms_version_id,
        )
        season_pass = create_season_pass(
            session,
            current.user_id,
            product_code=payload.product_code,
            payment_method=payload.payment_method,
            installments=payload.installments,
        )
        description = f"JOGA · {_product_label(session, DEFAULT_SEASON_PASS_CODE)} · temporada"
        if payload.payment_method == "pix":
            open_charge(
                session,
                adapter,
                kind=SEASON_PASS_REF,
                reference_id=season_pass.id,
                user_id=current.user_id,
                amount_cents=season_pass.amount_cents,
                description=description,
            )
        else:
            open_card_charge(
                session,
                adapter,
                kind=SEASON_PASS_REF,
                reference_id=season_pass.id,
                user_id=current.user_id,
                amount_cents=season_pass.amount_cents,
                description=description,
                installments_max=payload.installments,
                back_url=settings.catalog_v2_card_back_url,
            )
        view = CatalogSeasonPassResponse(
            season_pass=_season_pass_view(session, season_pass),
            payment=_payment_view(payment_for(session, SEASON_PASS_REF, season_pass.id)),
        )
        if key is not None:
            idempotency.finish(
                session,
                scope=scope,
                key=key,
                status_code=status.HTTP_201_CREATED,
                body=view.model_dump(mode="json"),
            )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return view


@router.get(
    "/season-passes/{season_pass_id}",
    response_model=CatalogSeasonPassResponse,
)
def read_season_pass(
    season_pass_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CatalogSeasonPassResponse:
    _guard_season_pass(settings)
    try:
        season_pass = get_season_pass(session, current.user_id, season_pass_id)
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None
    return CatalogSeasonPassResponse(
        season_pass=_season_pass_view(session, season_pass),
        payment=_payment_view(payment_for(session, SEASON_PASS_REF, season_pass.id)),
    )


@router.get(
    "/season-passes/{season_pass_id}/refund/quote",
    response_model=RefundQuoteView,
)
def quote_season_pass_refund(
    season_pass_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> RefundQuoteView:
    """Cotação sem efeitos; meses não usados e tickets resgatados do POST."""

    _guard_season_pass(settings)
    try:
        quote = season_pass_refund_quote(
            session,
            current.user_id,
            season_pass_id,
            refund_enabled=settings.catalog_v2_refund_enabled,
        )
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None
    return _quote_view(quote, settings.catalog_v2_refund_enabled)


@router.post(
    "/season-passes/{season_pass_id}/sync",
    response_model=CatalogSeasonPassResponse,
)
def sync_season_pass(
    season_pass_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CatalogSeasonPassResponse:
    _guard_season_pass(settings)
    try:
        season_pass = get_season_pass(session, current.user_id, season_pass_id)
        payment = payment_for(session, SEASON_PASS_REF, season_pass.id)
        if payment is None:
            raise PurchasePaymentNotFound
        sync_charge(session, adapter, payment)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    session.refresh(season_pass)
    return CatalogSeasonPassResponse(
        season_pass=_season_pass_view(session, season_pass),
        payment=_payment_view(payment_for(session, SEASON_PASS_REF, season_pass.id)),
    )


@router.post(
    "/season-passes/{season_pass_id}/simulate",
    response_model=CatalogSeasonPassResponse,
)
def simulate_season_pass_payment_endpoint(
    season_pass_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CatalogSeasonPassResponse:
    """Aprova o pagamento do passe no PSP simulado; inexistente em produção."""

    _guard_season_pass(settings)
    try:
        season_pass = simulate_season_pass_payment(
            session,
            current.user_id,
            season_pass_id,
            settings=settings,
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    session.refresh(season_pass)
    return CatalogSeasonPassResponse(
        season_pass=_season_pass_view(session, season_pass),
        payment=_payment_view(payment_for(session, SEASON_PASS_REF, season_pass.id)),
    )


@router.get(
    "/season-passes/{season_pass_id}/receipt",
    response_model=ReceiptView,
)
def read_season_pass_receipt(
    season_pass_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ReceiptView:
    _guard_season_pass(settings)
    try:
        season_pass = get_season_pass(session, current.user_id, season_pass_id)
        payment = payment_for(session, SEASON_PASS_REF, season_pass.id)
        if payment is None:
            raise PurchasePaymentNotFound
        if season_pass.paid_at is None and payment.paid_at is None:
            raise CatalogV2ReceiptUnavailable
    except Exception as exc:  # noqa: BLE001
        raise _handle(exc) from None
    paid_at = season_pass.paid_at or payment.paid_at
    assert paid_at is not None
    delivery = delivery_for(session, season_pass.id)
    tickets = delivery.tickets if delivery is not None else season_pass.tickets_granted
    unit = payment.amount_cents // max(1, tickets) if tickets else payment.amount_cents
    return ReceiptView(
        receipt_id=payment.id,
        issued_at=paid_at,
        status="paid",
        product_code=DEFAULT_SEASON_PASS_CODE,
        product_label=_product_label(session, DEFAULT_SEASON_PASS_CODE),
        tickets=tickets,
        amount_cents=payment.amount_cents,
        unit_amount_cents=unit,
        payment_method=season_pass.payment_method,
        installments=season_pass.installments,
        provider=payment.provider,
        paid_at=paid_at,
    )


@router.post(
    "/season-passes/{season_pass_id}/refund",
    response_model=RefundView,
)
def refund_season_pass_endpoint(
    season_pass_id: UUID,
    payload: RefundRequest,
    request: Request,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> RefundView:
    _guard_season_pass(settings)
    if not settings.catalog_v2_refund_enabled:
        raise _handle(CatalogV2RefundDisabled("refund_disabled"))
    if not payload.confirm:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "confirmation_required"},
        )
    try:
        refund = refund_season_pass(
            session,
            current.user_id,
            season_pass_id,
            adapter=adapter,
            reason=payload.reason,
            consent_ip_hash=request_ip_hash(request, settings),
        )
        session.commit()
    except (CatalogV2RefundPending, CatalogV2RefundFailed) as exc:
        # A auditoria do bloqueio/retentativa precisa sobreviver ao 409.
        session.commit()
        raise _handle(exc) from None
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return _refund_view(refund)


def _quote_view(quote: RefundQuote, refund_enabled: bool) -> RefundQuoteView:
    return RefundQuoteView(
        status=quote.status,
        eligible=quote.eligible,
        refund_enabled=refund_enabled,
        gross_cents=quote.gross_cents,
        fee_cents=quote.fee_cents,
        deduction_cents=quote.deduction_cents,
        net_cents=quote.net_cents,
        unavailable_reason=quote.unavailable_reason,
        window_ends_at=quote.window_ends_at,
    )


def _refund_view(refund: CatalogV2Refund) -> RefundView:
    if refund.status == "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "refund_pending"},
        )
    if refund.status == "failed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "refund_failed"},
        )
    processed_at = refund.processed_at or refund.requested_at
    return RefundView(
        status="refunded",
        refunded_at=processed_at,
        gross_cents=refund.gross_cents,
        fee_cents=refund.fee_cents,
        deduction_cents=refund.deduction_cents,
        net_cents=refund.net_cents,
    )


__all__ = [
    "CATALOG_CONTRACT_VERSION",
    "CatalogResponse",
    "router",
]
