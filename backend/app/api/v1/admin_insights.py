"""Painel de insights da plataforma (somente leitura)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.infrastructure.database.dependency import get_session
from app.modules.identity.clock import utcnow
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.insights.families import (
    BreakdownRow,
    FamilyKey,
    FamilyResult,
    FamilySummary,
    InvalidOrganization,
    InvalidPeriod,
    Metric,
    build_family,
    build_family_index,
)
from app.modules.insights.service import (
    Card,
    UnknownSport,
    build_overview,
)
from app.modules.insights.service import (
    InvalidPeriod as InvalidOverviewPeriod,
)

router = APIRouter(prefix="/admin/insights", tags=["admin-insights"])

CardValue = int | float | dict[str, int] | None


class InsightsCard(BaseModel):
    """Cartão único do topo; ``reason`` é null quando o cartão está disponível."""

    key: str
    label: str
    value: CardValue
    unit: str
    source: Literal["postgres", "posthog"]
    available: bool
    definition: str
    reason: str | None = None


class InsightsPeriod(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    start: datetime = Field(alias="from")
    end: datetime = Field(alias="to")


class InsightsFilters(BaseModel):
    sport: str | None
    city: str | None
    mode: str | None


class InsightsOverview(BaseModel):
    period: InsightsPeriod
    generated_at: datetime
    filters: InsightsFilters
    cards: list[InsightsCard]


FamilyMetricValue = int | float | None


class InsightsFamilyMetric(BaseModel):
    """Métrica de uma família; ``reason`` só existe quando ``available`` é false."""

    key: str
    label: str
    value: FamilyMetricValue
    unit: Literal["count", "percent", "seconds", "cents", "score"]
    source: Literal["postgres"]
    available: bool
    definition: str
    reason: str | None = None


class InsightsFamilyFilters(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    organization_id: uuid.UUID | None = Field(alias="organization_id")


class InsightsBreakdownRow(BaseModel):
    bucket: str
    label: str | None
    values: dict[str, FamilyMetricValue]


class InsightsBreakdown(BaseModel):
    dimension: Literal["day", "organization", "notification_kind"]
    rows: list[InsightsBreakdownRow]
    total: int
    limit: int
    offset: int


class InsightsFamily(BaseModel):
    family: FamilyKey
    label: str
    available: bool
    reason: str | None
    source: Literal["postgres"]
    definition: str
    period: InsightsPeriod
    generated_at: datetime
    filters: InsightsFamilyFilters
    metrics: list[InsightsFamilyMetric]
    breakdown: InsightsBreakdown


class InsightsFamilySummary(BaseModel):
    family: FamilyKey
    label: str
    available: bool
    reason: str | None
    source: Literal["postgres"]
    definition: str
    metrics_total: int
    metrics_available: int


class InsightsFamilyIndex(BaseModel):
    generated_at: datetime
    families: list[InsightsFamilySummary]


def _card(item: Card) -> InsightsCard:
    return InsightsCard(
        key=item.key,
        label=item.label,
        value=item.value,
        unit=item.unit,
        source=item.source,
        available=item.available,
        definition=item.definition,
        reason=item.reason,
    )


@router.get("/overview", response_model=InsightsOverview)
def read_overview(
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    period_from: Annotated[datetime, Query(alias="from")],
    period_to: Annotated[datetime, Query(alias="to")],
    sport: Annotated[str | None, Query(max_length=80)] = None,
    city: Annotated[str | None, Query(max_length=120)] = None,
    mode: Annotated[Literal["casual", "ranked"] | None, Query()] = None,
) -> InsightsOverview:
    """Agrega os 12 cartões da Visão geral; nunca retorna dado individual."""

    del admin
    try:
        overview = build_overview(
            session,
            from_at=period_from,
            to_at=period_to,
            sport=sport,
            city=city,
            mode=mode,
        )
    except InvalidOverviewPeriod as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid_period"},
        ) from exc
    except UnknownSport as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid_sport"},
        ) from exc

    return InsightsOverview(
        period=InsightsPeriod(start=overview.start, end=overview.end),
        generated_at=overview.generated_at,
        filters=InsightsFilters(
            sport=overview.sport,
            city=overview.city,
            mode=overview.mode,
        ),
        cards=[_card(item) for item in overview.cards],
    )


def _family_metric(item: Metric) -> InsightsFamilyMetric:
    return InsightsFamilyMetric(
        key=item.key,
        label=item.label,
        value=item.value,
        unit=item.unit,
        source=item.source,
        available=item.available,
        definition=item.definition,
        reason=item.reason,
    )


def _breakdown_row(item: BreakdownRow) -> InsightsBreakdownRow:
    return InsightsBreakdownRow(
        bucket=item.bucket,
        label=item.label,
        values=item.values,
    )


def _family_summary(item: FamilySummary) -> InsightsFamilySummary:
    return InsightsFamilySummary(
        family=item.family,
        label=item.label,
        available=item.available,
        reason=item.reason,
        source=item.source,
        definition=item.definition,
        metrics_total=item.metrics_total,
        metrics_available=item.metrics_available,
    )


def _family(result: FamilyResult, *, limit: int, offset: int) -> InsightsFamily:
    return InsightsFamily(
        family=result.family,
        label=result.label,
        available=result.available,
        reason=result.reason,
        source=result.source,
        definition=result.definition,
        period=InsightsPeriod(start=result.start, end=result.end),
        generated_at=result.generated_at,
        filters=InsightsFamilyFilters(organization_id=result.organization_id),
        metrics=[_family_metric(item) for item in result.metrics],
        breakdown=InsightsBreakdown(
            dimension=result.breakdown.dimension,
            rows=[_breakdown_row(item) for item in result.breakdown.rows],
            total=result.breakdown.total,
            limit=limit,
            offset=offset,
        ),
    )


@router.get("/families", response_model=InsightsFamilyIndex)
def read_families(
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
) -> InsightsFamilyIndex:
    """Lista as 6 famílias e o que está disponível em cada uma."""

    del admin
    return InsightsFamilyIndex(
        generated_at=utcnow(),
        families=[_family_summary(item) for item in build_family_index()],
    )


@router.get("/families/{family}", response_model=InsightsFamily)
def read_family(
    family: FamilyKey,
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    period_from: Annotated[datetime, Query(alias="from")],
    period_to: Annotated[datetime, Query(alias="to")],
    organization_id: Annotated[uuid.UUID | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> InsightsFamily:
    """Agregação read-only de uma família; filtro não suportado vira ``available:false``."""

    del admin
    try:
        result = build_family(
            session,
            family=family,
            from_at=period_from,
            to_at=period_to,
            organization_id=organization_id,
            limit=limit,
            offset=offset,
        )
    except InvalidPeriod as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid_period"},
        ) from exc
    except InvalidOrganization as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid_organization"},
        ) from exc

    return _family(result, limit=limit, offset=offset)


__all__ = ["router"]
