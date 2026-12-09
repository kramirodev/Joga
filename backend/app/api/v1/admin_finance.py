"""Leitura administrativa do extrato financeiro (somente leitura)."""

from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.api.v1.payments import OrganizationSummaryResponse
from app.core.pagination import ConflictingCursor, CursorNotFound, cursor_anchor
from app.infrastructure.database.dependency import get_session
from app.modules.finance.models import FinanceEvent
from app.modules.finance.overview import InvalidPeriod
from app.modules.finance.overview import build_overview as build_finance_overview
from app.modules.finance.service import count_events, list_events_page
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.payments.adapter import PspAdapter
from app.modules.payments.dependency import get_psp_adapter
from app.modules.payments.service import PaymentService

router = APIRouter(prefix="/admin/finance", tags=["admin-finance"])

EXPORT_COLUMNS = (
    "id",
    "event_type",
    "occurred_at",
    "recorded_at",
    "user_id",
    "ref_type",
    "ref_id",
    "amount_cents",
    "currency",
    "metadata",
    "source",
    "dedupe_key",
    "created_at",
)


class FinanceEventItem(BaseModel):
    id: uuid.UUID
    event_type: str
    occurred_at: datetime
    recorded_at: datetime
    user_id: uuid.UUID | None
    ref_type: str | None
    ref_id: uuid.UUID | None
    amount_cents: int | None
    currency: str
    metadata: dict[str, Any]
    source: str
    dedupe_key: str | None
    created_at: datetime


class FinanceEventPage(BaseModel):
    items: list[FinanceEventItem]
    total: int
    limit: int
    offset: int
    # Cursor keyset por ``(occurred_at DESC, id DESC)``. ``has_more`` indica que
    # existe pelo menos uma linha além desta página na direção pedida
    # (``after_id``/``offset`` = mais antigas; ``before_id`` = mais novas).
    # ``next_after_id`` só aparece ao avançar; ``prev_before_id`` aponta para a
    # página mais nova quando a consulta usou cursor ou ``offset``.
    has_more: bool = False
    next_after_id: uuid.UUID | None = None
    prev_before_id: uuid.UUID | None = None


class PlatformOrganizationSummaryResponse(OrganizationSummaryResponse):
    """Resumo interno: só o ``platform_admin`` vê a margem da plataforma."""

    joga_fee_cents: int


class FinanceMetric(BaseModel):
    """Cartão do painel: valor, unidade, fonte, definição e disponibilidade."""

    key: str
    label: str
    value: int | None
    unit: Literal["cents", "count"]
    source: str
    available: bool
    definition: str
    reason: str | None = None


class FinanceOverviewPeriod(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    start: datetime = Field(alias="from")
    end: datetime = Field(alias="to")


class FinanceOverview(BaseModel):
    period: FinanceOverviewPeriod
    generated_at: datetime
    metrics: list[FinanceMetric]


def _item(event: FinanceEvent) -> FinanceEventItem:
    return FinanceEventItem(
        id=event.id,
        event_type=event.event_type,
        occurred_at=event.occurred_at,
        recorded_at=event.recorded_at,
        user_id=event.user_id,
        ref_type=event.ref_type,
        ref_id=event.ref_id,
        amount_cents=event.amount_cents,
        currency=event.currency,
        metadata=event.event_metadata or {},
        source=event.source,
        dedupe_key=event.dedupe_key,
        created_at=event.created_at,
    )


def _csv(events: list[FinanceEventItem]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(EXPORT_COLUMNS)
    for item in events:
        payload = item.model_dump(mode="json")
        payload["metadata"] = json.dumps(payload.get("metadata") or {}, ensure_ascii=False)
        writer.writerow([payload.get(column) for column in EXPORT_COLUMNS])
    return buffer.getvalue()


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


@router.get("/events", response_model=FinanceEventPage)
def read_finance_events(
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    event_type: Annotated[str | None, Query(max_length=40)] = None,
    occurred_from: Annotated[datetime | None, Query(alias="from")] = None,
    occurred_to: Annotated[datetime | None, Query(alias="to")] = None,
    user_id: Annotated[uuid.UUID | None, Query()] = None,
    ref_type: Annotated[str | None, Query(max_length=24)] = None,
    ref_id: Annotated[uuid.UUID | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    after_id: Annotated[uuid.UUID | None, Query()] = None,
    before_id: Annotated[uuid.UUID | None, Query()] = None,
    format_: Annotated[Literal["json", "csv"], Query(alias="format")] = "json",
) -> FinanceEventPage | Response:
    """Lista eventos sem update/delete. ``?format=csv`` exporta as mesmas colunas.

    Paginação: ``offset`` continua válido; ``after_id`` avança (mais antigos) e
    ``before_id`` volta (mais novos) por ``(occurred_at DESC, id DESC)``. O
    cursor tem precedência sobre ``offset`` e precisa pertencer ao escopo dos
    filtros; fora dele responde ``404 cursor_not_found``. UUID malformado é
    ``422`` e mandar os dois cursores é ``400 conflicting_cursor``.
    """

    del admin
    try:
        cursor_anchor(after_id, before_id)
        page = list_events_page(
            session,
            event_type=event_type,
            occurred_from=occurred_from,
            occurred_to=occurred_to,
            user_id=user_id,
            ref_type=ref_type,
            ref_id=ref_id,
            limit=limit,
            offset=offset,
            after_id=after_id,
            before_id=before_id,
        )
    except ConflictingCursor as exc:
        raise _error(status.HTTP_400_BAD_REQUEST, "conflicting_cursor") from exc
    except CursorNotFound as exc:
        raise _error(status.HTTP_404_NOT_FOUND, "cursor_not_found") from exc
    total = count_events(
        session,
        event_type=event_type,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
    )
    items = [_item(row) for row in page.events]
    if format_ == "csv":
        return Response(
            content=_csv(items),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="finance-events.csv"',
            },
        )
    used_cursor = after_id is not None or before_id is not None
    return FinanceEventPage(
        items=items,
        total=total,
        limit=limit,
        # Com cursor o deslocamento não é aplicado.
        offset=0 if used_cursor else offset,
        has_more=page.has_more,
        next_after_id=items[-1].id if page.has_more and items and before_id is None else None,
        prev_before_id=items[0].id if items and (used_cursor or offset > 0) else None,
    )


@router.get("/overview", response_model=FinanceOverview)
def read_finance_overview(
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    period_from: Annotated[datetime, Query(alias="from")],
    period_to: Annotated[datetime, Query(alias="to")],
) -> FinanceOverview:
    """Agregado financeiro da plataforma para ``[from, to)`` em UTC.

    Somente leitura e restrito a ``platform_admin``. Não devolve identidade
    alguma (sem e-mail, CPF, nome ou ``user_id``): apenas somas e contagens com
    a fonte e a definição de cada cartão. Métricas de fluxo usam o período;
    saldos (repasse pendente e contestação aberta) refletem o instante da
    consulta. ``from``/``to`` são obrigatórios; ``from >= to`` responde
    ``422 invalid_period`` e uma tabela-fonte ausente vira
    ``available=false``/``reason="fonte_indisponivel"`` em vez de zero.
    """

    del admin
    try:
        overview = build_finance_overview(
            session,
            from_at=period_from,
            to_at=period_to,
        )
    except InvalidPeriod as exc:
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_period") from exc
    return FinanceOverview(
        period=FinanceOverviewPeriod(start=overview.start, end=overview.end),
        generated_at=overview.generated_at,
        metrics=[
            FinanceMetric(
                key=item.key,
                label=item.label,
                value=item.value,
                unit=item.unit,
                source=item.source,
                available=item.available,
                definition=item.definition,
                reason=item.reason,
            )
            for item in overview.metrics
        ],
    )


@router.get(
    "/organizations/{organization_id}/summary",
    response_model=PlatformOrganizationSummaryResponse,
)
def read_organization_summary(
    organization_id: uuid.UUID,
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    adapter: Annotated[PspAdapter, Depends(get_psp_adapter)],
) -> PlatformOrganizationSummaryResponse:
    """Resumo financeiro interno da organização, com ``joga_fee_cents``.

    Rota exclusiva de ``platform_admin``. O mesmo resumo na rota da organização
    omite a margem da plataforma; aqui ela permanece disponível para
    conciliação e leitura operacional.
    """

    del admin
    summary = PaymentService(session, adapter).organization_summary(organization_id)
    return PlatformOrganizationSummaryResponse(**summary)


__all__ = ["router"]
