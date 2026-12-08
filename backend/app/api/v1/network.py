"""Resumo agregado da rede de quadras (ADR 0045, Fase 5).

Rota autenticada, sem PII. O bloco pago é liberado pelo entitlement de passe
lido no servidor (``active_pass_entitlement``), nunca por decisão do cliente.
"""

from __future__ import annotations

from datetime import date, datetime
from enum import IntEnum
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.infrastructure.database.dependency import get_session
from app.modules.identity.clock import utcnow
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.network.service import build_summary
from app.modules.passes.service import active_pass_entitlement

router = APIRouter(tags=["network"])


class NetworkWindow(IntEnum):
    WEEK = 7
    MONTH = 30


class SlotView(BaseModel):
    band: str
    bookings: int
    free_seats: int


class CourtView(BaseModel):
    court_id: UUID
    name: str
    city: str | None
    state: str | None
    matches: int
    lobbies: int
    best_slots: list[SlotView]


class MovementView(BaseModel):
    date: date
    matches: int
    lobbies: int


class DensityCellView(BaseModel):
    court_id: UUID
    court_name: str
    city: str | None
    state: str | None
    band: str
    matches: int
    level: str


class StrongestCourtView(BaseModel):
    court_id: UUID
    name: str
    city: str | None
    state: str | None
    matches: int
    level: str


class OccupancyView(BaseModel):
    court_id: UUID
    name: str
    bookings: int
    seats: int
    filled_seats: int
    occupancy_rate: float


class PassOnlyView(BaseModel):
    available: bool
    reason: str | None = None
    density: list[DensityCellView] | None = None
    strongest_courts: list[StrongestCourtView] | None = None
    occupancy: list[OccupancyView] | None = None


class NetworkSummaryView(BaseModel):
    generated_at: datetime
    updated_on: date
    window_days: int
    region: str | None
    sample_size: int
    minimum_sample: int
    available: bool
    reason: str | None
    courts: list[CourtView]
    movement: list[MovementView]
    pass_only: PassOnlyView


@router.get("/network/summary", response_model=NetworkSummaryView)
def read_network_summary(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    region: Annotated[str | None, Query(max_length=120)] = None,
    window_days: Annotated[NetworkWindow, Query()] = NetworkWindow.WEEK,
) -> NetworkSummaryView:
    """Quadras, movimento e o bloco pago da rede, agregados e sem PII.

    Sem passe, o bloco pago responde ``available=false`` e ``reason=pass_required``.
    Amostra insuficiente também responde ``available=false`` com motivo, nunca
    com zero inventado.
    """

    moment = utcnow()
    entitlement = active_pass_entitlement(session, current.user_id, moment)
    summary = build_summary(
        session,
        window_days=window_days,
        region=region,
        entitled=entitlement.active,
        now=moment,
    )
    pass_only = summary.pass_only
    return NetworkSummaryView(
        generated_at=summary.generated_at,
        updated_on=summary.updated_on,
        window_days=summary.window_days,
        region=summary.region,
        sample_size=summary.sample_size,
        minimum_sample=summary.minimum_sample,
        available=summary.available,
        reason=summary.reason,
        courts=[
            CourtView(
                court_id=court.court_id,
                name=court.name,
                city=court.city,
                state=court.state,
                matches=court.matches,
                lobbies=court.lobbies,
                best_slots=[
                    SlotView(
                        band=slot.band,
                        bookings=slot.bookings,
                        free_seats=slot.free_seats,
                    )
                    for slot in court.best_slots
                ],
            )
            for court in summary.courts
        ],
        movement=[
            MovementView(date=point.day, matches=point.matches, lobbies=point.lobbies)
            for point in summary.movement
        ],
        pass_only=PassOnlyView(
            available=pass_only.available,
            reason=pass_only.reason,
            density=(
                [
                    DensityCellView(
                        court_id=cell.court_id,
                        court_name=cell.court_name,
                        city=cell.city,
                        state=cell.state,
                        band=cell.band,
                        matches=cell.matches,
                        level=cell.level,
                    )
                    for cell in pass_only.density
                ]
                if pass_only.available
                else None
            ),
            strongest_courts=(
                [
                    StrongestCourtView(
                        court_id=item.court_id,
                        name=item.name,
                        city=item.city,
                        state=item.state,
                        matches=item.matches,
                        level=item.level,
                    )
                    for item in pass_only.strongest_courts
                ]
                if pass_only.available
                else None
            ),
            occupancy=(
                [
                    OccupancyView(
                        court_id=item.court_id,
                        name=item.name,
                        bookings=item.bookings,
                        seats=item.seats,
                        filled_seats=item.filled_seats,
                        occupancy_rate=item.occupancy_rate,
                    )
                    for item in pass_only.occupancy
                ]
                if pass_only.available
                else None
            ),
        ),
    )
