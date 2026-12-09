"""Leitura administrativa do índice de confiabilidade da quadra (ADR 0090).

O número é interno: só ``platform_admin`` lê o score e os eventos. O catálogo
público, a quadra e o jogador não recebem este endpoint nem qualquer motivo do
índice (§2.1, §2.8 e critério de aceite 16).
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.infrastructure.database.dependency import get_session
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.venue_trust.models import VenueTrustEvent
from app.modules.venue_trust.scoring import EVENT_LABELS
from app.modules.venue_trust.service import VenueSpaceNotFound, VenueTrustService

router = APIRouter(prefix="/admin/venues", tags=["admin-venue-trust"])


class VenueTrustEventView(BaseModel):
    """Evento auditável do índice; só IDs internos, sem PII."""

    id: UUID
    event_type: str
    label: str
    base_delta: int
    multiplier: float
    effective_delta: float
    booking_id: UUID | None
    ref: str
    occurred_at: datetime
    created_at: datetime
    reversed_at: datetime | None
    source: str


class VenueTrustView(BaseModel):
    """Score atual da quadra e a página de eventos que o sustentam."""

    venue_space_id: UUID
    score: float
    qualifying_events: int
    status: str
    algorithm_version: str
    computed_at: datetime
    total_events: int
    page: int
    page_size: int
    events: list[VenueTrustEventView]


def _event_view(event: VenueTrustEvent) -> VenueTrustEventView:
    return VenueTrustEventView(
        id=event.id,
        event_type=event.event_type,
        label=EVENT_LABELS.get(event.event_type, event.event_type),
        base_delta=event.base_delta,
        multiplier=event.multiplier,
        effective_delta=event.effective_delta,
        booking_id=event.booking_id,
        ref=event.ref,
        occurred_at=event.occurred_at,
        created_at=event.created_at,
        reversed_at=event.reversed_at,
        source=event.source,
    )


@router.get("/{venue_space_id}/trust", response_model=VenueTrustView)
def read_venue_trust(
    venue_space_id: UUID,
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> VenueTrustView:
    """Score de confiabilidade da quadra e histórico paginado de eventos."""

    del admin
    service = VenueTrustService(session)
    try:
        snapshot = service.snapshot(venue_space_id, page=page, page_size=page_size)
    except VenueSpaceNotFound:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "venue_space_not_found"},
        ) from None
    return VenueTrustView(
        venue_space_id=snapshot.venue_space_id,
        score=round(snapshot.score, 2),
        qualifying_events=snapshot.qualifying_events,
        status=snapshot.status,
        algorithm_version=snapshot.algorithm_version,
        computed_at=snapshot.computed_at,
        total_events=snapshot.total_events,
        page=page,
        page_size=page_size,
        events=[_event_view(event) for event in snapshot.events],
    )


__all__ = ["router"]
