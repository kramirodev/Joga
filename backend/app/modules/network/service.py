"""Agregação diária da rede de quadras (ADR 0045, Fase 5).

A leitura é feita sobre o que já existe -- partidas concluídas, reservas de
lobby de matchmaking, lobbies fechados e presença de reserva -- sem tabela
materializada e sem nova coleta.

Contrato de privacidade:
- nunca retorna ``user_id``, lista de participantes ou coordenada precisa;
- região é cidade/UF do estabelecimento, nunca posição de jogador;
- toda célula abaixo da amostra mínima é omitida;
- quando não há amostra suficiente a resposta é ``available=false`` com motivo,
  nunca um zero que finge ser medição.

Amostra: a ADR 0045 define 20 atividades por 30 dias. Para janelas menores o
limiar escala pela mesma taxa (7 dias -> 5 atividades) e o valor realmente
usado vai no payload em ``minimum_sample``.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from math import ceil
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.modules.bookings.models import Booking, BookingParticipant
from app.modules.closed_lobbies.models import ClosedLobby
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.matches.models import Match
from app.modules.organizations.models import OrganizationVenue
from app.modules.stats.service import LOCAL_ZONE, band_for
from app.modules.venues.models import VenueSpace

DEFAULT_WINDOW_DAYS = 7
ALLOWED_WINDOW_DAYS = (7, 30)
MIN_SAMPLE_PER_30_DAYS = 20
# Reservas que representam uso real da quadra; canceladas, recusadas e expiradas
# não entram em nenhuma contagem.
ACTIVE_BOOKING_STATUSES = ("CONFIRMED", "COMPLETED", "SUBSTITUTING")
TOP_SLOTS = 3
TOP_COURTS = 10


@dataclass(frozen=True)
class SlotSummary:
    """Faixa de horário de uma quadra, com o que sobrou de vaga."""

    band: str
    bookings: int
    free_seats: int


@dataclass(frozen=True)
class CourtSummary:
    court_id: uuid.UUID
    name: str
    city: str | None
    state: str | None
    matches: int
    lobbies: int
    best_slots: list[SlotSummary]


@dataclass(frozen=True)
class MovementPoint:
    day: date
    matches: int
    lobbies: int


@dataclass(frozen=True)
class DensityCell:
    court_id: uuid.UUID
    court_name: str
    city: str | None
    state: str | None
    band: str
    matches: int
    level: str


@dataclass(frozen=True)
class StrongestCourt:
    court_id: uuid.UUID
    name: str
    city: str | None
    state: str | None
    matches: int
    level: str


@dataclass(frozen=True)
class OccupancySummary:
    court_id: uuid.UUID
    name: str
    bookings: int
    seats: int
    filled_seats: int
    occupancy_rate: float


@dataclass(frozen=True)
class PassOnlySummary:
    available: bool
    reason: str | None = None
    density: list[DensityCell] = field(default_factory=list)
    strongest_courts: list[StrongestCourt] = field(default_factory=list)
    occupancy: list[OccupancySummary] = field(default_factory=list)


@dataclass(frozen=True)
class NetworkSummary:
    generated_at: datetime
    updated_on: date
    window_days: int
    region: str | None
    sample_size: int
    minimum_sample: int
    available: bool
    reason: str | None
    courts: list[CourtSummary]
    movement: list[MovementPoint]
    pass_only: PassOnlySummary


@dataclass
class _CourtAccumulator:
    court_id: uuid.UUID
    name: str
    city: str | None
    state: str | None
    matches: int = 0
    lobbies: int = 0
    seats: int = 0
    filled_seats: int = 0
    slot_bookings: dict[str, int] = field(default_factory=dict)
    slot_free_seats: dict[str, int] = field(default_factory=dict)
    matches_by_band: dict[str, int] = field(default_factory=dict)


@dataclass
class _DailyAccumulator:
    matches: int = 0
    lobbies: int = 0


def minimum_sample(window_days: int) -> int:
    """Limiar de amostra para a janela, na mesma taxa de 20 por 30 dias."""

    return max(1, ceil(MIN_SAMPLE_PER_30_DAYS * window_days / 30))


def _level(value: int, minimum: int) -> str:
    return "alta" if value >= minimum * 2 else "média"


def _region_clause(region: str | None) -> list[Any]:
    if region is None:
        return []
    needle = region.strip().lower()
    if not needle:
        return []
    return [
        or_(
            func.lower(OrganizationVenue.city) == needle,
            func.lower(OrganizationVenue.state) == needle,
        )
    ]


def _booking_rows(
    session: Session,
    *,
    since: datetime,
    until: datetime,
    region: str | None,
) -> list[Any]:
    """Reservas de lobby (matchmaking ou fechado) que ocuparam quadra."""

    statement = (
        select(
            Booking.lobby_id,
            Booking.closed_lobby_id,
            Booking.id,
            Booking.starts_at,
            Booking.seats,
            VenueSpace.id,
            VenueSpace.name,
            OrganizationVenue.city,
            OrganizationVenue.state,
            func.count(BookingParticipant.id),
        )
        .join(VenueSpace, VenueSpace.id == Booking.venue_space_id)
        .join(OrganizationVenue, OrganizationVenue.id == VenueSpace.organization_venue_id)
        .outerjoin(
            BookingParticipant,
            and_(
                BookingParticipant.booking_id == Booking.id,
                BookingParticipant.active.is_(True),
            ),
        )
        .where(
            Booking.starts_at >= since,
            Booking.starts_at < until,
            Booking.status.in_(ACTIVE_BOOKING_STATUSES),
            *_region_clause(region),
        )
        .group_by(
            Booking.lobby_id,
            Booking.closed_lobby_id,
            Booking.id,
            Booking.starts_at,
            Booking.seats,
            VenueSpace.id,
            VenueSpace.name,
            OrganizationVenue.city,
            OrganizationVenue.state,
        )
    )
    return list(session.execute(statement).all())


def _match_rows(
    session: Session,
    *,
    since: datetime,
    until: datetime,
    region: str | None,
) -> list[Any]:
    """Partidas finalizadas no período, resolvidas para a quadra via reserva."""

    statement = (
        select(
            Match.id,
            Match.scheduled_start_at,
            VenueSpace.id,
            VenueSpace.name,
            OrganizationVenue.city,
            OrganizationVenue.state,
        )
        # Reserva da origem da partida: matchmaking (``lobby_id``) ou lobby
        # fechado (``closed_lobby_id``). A quadra vem da reserva ou, no lobby
        # fechado de quadra pública, do próprio lobby (sem reserva paga).
        .outerjoin(
            Booking,
            or_(
                Booking.lobby_id == Match.lobby_id,
                Booking.closed_lobby_id == Match.closed_lobby_id,
            ),
        )
        .outerjoin(ClosedLobby, ClosedLobby.id == Match.closed_lobby_id)
        .join(
            VenueSpace,
            VenueSpace.id == func.coalesce(Booking.venue_space_id, ClosedLobby.space_id),
        )
        .join(OrganizationVenue, OrganizationVenue.id == VenueSpace.organization_venue_id)
        .where(
            Match.state == "FINALIZED",
            Match.scheduled_start_at >= since,
            Match.scheduled_start_at < until,
            # A partida só é contada se a reserva que a sustenta não foi
            # cancelada; o lobby fechado público não tem reserva e continua
            # válido pela quadra registrada nele.
            or_(
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                and_(Booking.id.is_(None), ClosedLobby.space_id.is_not(None)),
            ),
            *_region_clause(region),
        )
    )
    return list(session.execute(statement).all())


def _court_for(
    courts: dict[uuid.UUID, _CourtAccumulator],
    space_id: uuid.UUID,
    name: str,
    city: str | None,
    state: str | None,
) -> _CourtAccumulator:
    court = courts.get(space_id)
    if court is None:
        court = _CourtAccumulator(court_id=space_id, name=name, city=city, state=state)
        courts[space_id] = court
    return court


def _build_daily_series(
    days: dict[date, _DailyAccumulator],
    *,
    today: date,
    window_days: int,
) -> list[MovementPoint]:
    slots: list[MovementPoint] = []
    for offset in range(window_days - 1, -1, -1):
        day = today - timedelta(days=offset)
        bucket = days.get(day)
        slots.append(
            MovementPoint(
                day=day,
                matches=bucket.matches if bucket else 0,
                lobbies=bucket.lobbies if bucket else 0,
            )
        )
    return slots


def _best_slots(court: _CourtAccumulator) -> list[SlotSummary]:
    slots = [
        SlotSummary(
            band=band,
            bookings=bookings,
            free_seats=max(0, court.slot_free_seats.get(band, 0)),
        )
        for band, bookings in court.slot_bookings.items()
    ]
    slots.sort(key=lambda item: (-item.free_seats, -item.bookings, item.band))
    return slots[:TOP_SLOTS]


def _court_summary(court: _CourtAccumulator) -> CourtSummary:
    return CourtSummary(
        court_id=court.court_id,
        name=court.name,
        city=court.city,
        state=court.state,
        matches=court.matches,
        lobbies=court.lobbies,
        best_slots=_best_slots(court),
    )


def _density(courts: list[_CourtAccumulator], *, minimum: int) -> list[DensityCell]:
    cells: list[DensityCell] = []
    for court in courts:
        for band, matches in court.matches_by_band.items():
            if matches < minimum:
                continue
            cells.append(
                DensityCell(
                    court_id=court.court_id,
                    court_name=court.name,
                    city=court.city,
                    state=court.state,
                    band=band,
                    matches=matches,
                    level=_level(matches, minimum),
                )
            )
    cells.sort(key=lambda item: (-item.matches, item.court_name, item.band))
    return cells


def _strongest(courts: list[_CourtAccumulator], *, minimum: int) -> list[StrongestCourt]:
    ranked = [
        StrongestCourt(
            court_id=court.court_id,
            name=court.name,
            city=court.city,
            state=court.state,
            matches=court.matches,
            level=_level(court.matches, minimum),
        )
        for court in courts
        if court.matches >= minimum
    ]
    ranked.sort(key=lambda item: (-item.matches, item.name))
    return ranked[:TOP_COURTS]


def _occupancy(courts: list[_CourtAccumulator], *, minimum: int) -> list[OccupancySummary]:
    rows: list[OccupancySummary] = []
    for court in courts:
        if court.lobbies < minimum or court.seats <= 0:
            continue
        rows.append(
            OccupancySummary(
                court_id=court.court_id,
                name=court.name,
                bookings=court.lobbies,
                seats=court.seats,
                filled_seats=court.filled_seats,
                occupancy_rate=round(min(court.filled_seats, court.seats) / court.seats, 4),
            )
        )
    rows.sort(key=lambda item: (-item.occupancy_rate, item.name))
    return rows[:TOP_COURTS]


def _pass_only(
    courts: list[_CourtAccumulator],
    *,
    entitled: bool,
    available: bool,
    minimum: int,
) -> PassOnlySummary:
    if not entitled:
        return PassOnlySummary(available=False, reason="pass_required")
    if not available:
        return PassOnlySummary(available=False, reason="insufficient_sample")

    density = _density(courts, minimum=minimum)
    strongest = _strongest(courts, minimum=minimum)
    occupancy = _occupancy(courts, minimum=minimum)
    if not density and not strongest and not occupancy:
        return PassOnlySummary(available=False, reason="insufficient_sample")
    return PassOnlySummary(
        available=True,
        density=density,
        strongest_courts=strongest,
        occupancy=occupancy,
    )


def build_summary(
    session: Session,
    *,
    window_days: int = DEFAULT_WINDOW_DAYS,
    region: str | None = None,
    entitled: bool = False,
    now: datetime | None = None,
) -> NetworkSummary:
    """Monta o resumo da rede para a janela e a região pedidas.

    ``entitled`` vem do entitlement de passe lido no servidor; a agregação não
    decide autorização, apenas respeita o que o chamador já verificou.
    """

    moment = ensure_utc(now or utcnow())
    days = window_days if window_days in ALLOWED_WINDOW_DAYS else DEFAULT_WINDOW_DAYS
    since = moment - timedelta(days=days)
    minimum = minimum_sample(days)

    courts: dict[uuid.UUID, _CourtAccumulator] = {}
    daily: dict[date, _DailyAccumulator] = defaultdict(_DailyAccumulator)
    sample_size = 0

    booking_rows = _booking_rows(session, since=since, until=moment, region=region)
    for row in booking_rows:
        starts_at = row[3]
        seats = row[4]
        space_id, name, city, state = row[5], row[6], row[7], row[8]
        filled_seats = int(row[9] or 0)
        court = _court_for(courts, space_id, name, city, state)
        court.lobbies += 1
        court.seats += seats
        court.filled_seats += filled_seats
        when = ensure_utc(starts_at)
        band = band_for(when)
        court.slot_bookings[band] = court.slot_bookings.get(band, 0) + 1
        court.slot_free_seats[band] = court.slot_free_seats.get(band, 0) + max(
            0, seats - filled_seats
        )
        daily[when.astimezone(LOCAL_ZONE).date()].lobbies += 1
        sample_size += 1

    for _match_id, scheduled, space_id, name, city, state in _match_rows(
        session, since=since, until=moment, region=region
    ):
        court = _court_for(courts, space_id, name, city, state)
        court.matches += 1
        band = band_for(scheduled)
        court.matches_by_band[band] = court.matches_by_band.get(band, 0) + 1
        daily[ensure_utc(scheduled).astimezone(LOCAL_ZONE).date()].matches += 1
        sample_size += 1

    qualifying = [court for court in courts.values() if court.matches + court.lobbies >= minimum]
    qualifying.sort(key=lambda court: (-(court.matches + court.lobbies), court.name))
    available = bool(qualifying)

    today = moment.astimezone(LOCAL_ZONE).date()
    return NetworkSummary(
        generated_at=moment,
        updated_on=today,
        window_days=days,
        region=region.strip() if region and region.strip() else None,
        sample_size=sample_size,
        minimum_sample=minimum,
        available=available,
        reason=None if available else "insufficient_sample",
        courts=[_court_summary(court) for court in qualifying],
        movement=_build_daily_series(daily, today=today, window_days=days) if available else [],
        pass_only=_pass_only(
            qualifying,
            entitled=entitled,
            available=available,
            minimum=minimum,
        ),
    )
