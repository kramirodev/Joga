"""Painel de insights da plataforma (somente leitura)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.infrastructure.database.dependency import get_session
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.insights.service import (
    Card,
    InvalidPeriod,
    UnknownSport,
    build_overview,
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
    except InvalidPeriod as exc:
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


__all__ = ["router"]
