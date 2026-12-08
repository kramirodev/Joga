"""Leitura administrativa do extrato financeiro (somente leitura)."""

from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.api.v1.payments import OrganizationSummaryResponse
from app.infrastructure.database.dependency import get_session
from app.modules.finance.models import FinanceEvent
from app.modules.finance.service import count_events, list_events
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


class PlatformOrganizationSummaryResponse(OrganizationSummaryResponse):
    """Resumo interno: só o ``platform_admin`` vê a margem da plataforma."""

    joga_fee_cents: int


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
    format_: Annotated[Literal["json", "csv"], Query(alias="format")] = "json",
) -> FinanceEventPage | Response:
    """Lista eventos sem update/delete. ``?format=csv`` exporta as mesmas colunas."""

    del admin
    total = count_events(
        session,
        event_type=event_type,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
    )
    rows = list_events(
        session,
        event_type=event_type,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        user_id=user_id,
        ref_type=ref_type,
        ref_id=ref_id,
        limit=limit,
        offset=offset,
    )
    items = [_item(row) for row in rows]
    if format_ == "csv":
        return Response(
            content=_csv(items),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="finance-events.csv"',
            },
        )
    return FinanceEventPage(items=items, total=total, limit=limit, offset=offset)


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
