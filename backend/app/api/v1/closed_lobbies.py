"""Endpoints do lobby fechado (ADR 0081, Fase 1).

Rotas autenticadas, independentes do matchmaking. O cliente nunca envia
status, contagem, preço ou rating: só escolhe formato, quadra, divisão de
pagamento, nível e horário. A resposta é sempre um resumo público; nenhum
dado de contato, CPF, localização ou MMR é exposto.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.infrastructure.database.dependency import get_session
from app.modules.avatar.public import avatar_urls_for
from app.modules.bookings.models import Booking
from app.modules.bookings.service import CourtCandidate
from app.modules.closed_lobbies.models import (
    PUBLIC_CATEGORY,
    ClosedLobby,
    ClosedLobbyJoinRequest,
    ClosedLobbyParticipant,
    ClosedLobbyPoll,
    ClosedLobbySettlement,
    ClosedLobbyShareOffer,
)
from app.modules.closed_lobbies.service import (
    ActiveLobbyExists,
    AlreadyJoined,
    ApprovalRequired,
    CannotCancelConfirmed,
    CannotKickOwner,
    ClosedLobbyError,
    ClosedLobbyService,
    CourtAlreadySelected,
    CourtNeedsParticipants,
    CourtNotSelectable,
    CourtSpaceOutOfCategory,
    CourtSpaceUnavailable,
    InsufficientTickets,
    InvalidCourtChoice,
    InvalidFormat,
    InvalidPollCategory,
    InvalidQueueJoinMode,
    InvalidShareOfferStep,
    InvalidStartTime,
    JoinModeNotApproval,
    JoinRequestAlreadyPending,
    JoinRequestNotFound,
    JoinRequestNotPending,
    KickTargetNotFound,
    LobbyCancelled,
    LobbyFull,
    LobbyKeyRequiredError,
    LobbyNotFound,
    LobbyNotOpen,
    NotMember,
    NotOwner,
    OwnerCannotLeave,
    PollAlreadyActive,
    PollNeedsParticipants,
    PollNotEligible,
    PollNotExecuted,
    PollNotFound,
    PollNotOpen,
    PollWindowClosed,
    PollWindowOpen,
    PollWithoutCategory,
    SettlementBookingConflict,
    SettlementNotAvailable,
    SettlementNotFound,
    SettlementNotPending,
    ShareOfferAboveCap,
    ShareOfferNotActive,
    ShareOfferNotAvailable,
    ShareOfferNotFound,
    ShareOfferWindowClosed,
    TicketRuleUnavailable,
    minimum_tickets_for_format,
    ticket_balance,
)
from app.modules.closed_lobbies.share_offers import requested_tickets
from app.modules.idempotency import service as idempotency
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import User
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.profile.models import Sport, SportFormat, UserProfile
from app.modules.venues.models import VenueSpace

router = APIRouter(prefix="/closed-lobbies", tags=["closed-lobbies"])

CourtType = Literal["PUBLIC", "PRIVATE"]
PaymentSplit = Literal["OWNER_100", "OWNER_50", "ALL"]
Level = Literal["beginner", "intermediate", "advanced"]
QueueJoinMode = Literal["CLOSED", "AUTO", "APPROVAL"]
JoinRequestStatus = Literal["PENDING", "APPROVED", "DECLINED", "CANCELLED"]


class CreateClosedLobbyRequest(BaseModel):
    format_id: UUID
    court_type: CourtType
    payment_split: PaymentSplit = "OWNER_100"
    level: Level | None = None
    scheduled_start_at: datetime
    duration_minutes: int | None = None
    queue_join_mode: QueueJoinMode = "CLOSED"


class UpdateClosedLobbyRequest(BaseModel):
    queue_join_mode: QueueJoinMode


class PersonView(BaseModel):
    user_id: UUID
    display_name: str | None
    tag: str
    avatar_url: str | None


class SportView(BaseModel):
    id: UUID
    slug: str
    name: str


class FormatView(BaseModel):
    id: UUID
    slug: str
    name: str
    team_size: int
    total_participants: int


class ClosedLobbySummaryView(BaseModel):
    id: UUID
    type: Literal["closed"] = "closed"
    court_type: str
    payment_split: str
    status: str
    queue_join_mode: str
    level: str
    scheduled_start_at: datetime
    scheduled_end_at: datetime
    duration_minutes: int
    min_players: int
    max_players: int
    participant_count: int
    spots_left: int
    tickets_required_min: int | None
    sport: SportView
    format: FormatView
    owner: PersonView


class ViewerStateView(BaseModel):
    is_owner: bool
    is_member: bool


class JoinRequestView(BaseModel):
    id: UUID
    lobby_id: UUID
    user_id: UUID
    status: JoinRequestStatus
    created_at: datetime
    decided_at: datetime | None
    decided_by: UUID | None
    person: PersonView


class ClosedLobbyDetailView(ClosedLobbySummaryView):
    participants: list[PersonView]
    viewer: ViewerStateView
    tickets_balance: int


class ClosedLobbyListView(BaseModel):
    items: list[ClosedLobbySummaryView]
    total: int
    limit: int
    offset: int


class PollVoteRequest(BaseModel):
    category: str
    who_decides: Literal["SYSTEM", "USERS"]


class PollOptionView(BaseModel):
    code: str
    label: str
    tickets_per_seat: int
    is_public: bool
    is_eligible: bool


class PollVoteView(BaseModel):
    user_id: UUID
    display_name: str | None
    tag: str
    avatar_url: str | None
    category: str
    who_decides: Literal["SYSTEM", "USERS"]
    voted_at: datetime


class PollViewerView(BaseModel):
    is_owner: bool
    can_vote: bool
    tickets_balance: int
    eligible_categories: dict[str, bool]


class PollQuorumView(BaseModel):
    eligible_participants: int
    category_eligible: int
    category_quorum: int
    who_decides_quorum: int
    category_votes: int
    who_decides_votes: int
    quorum_met: bool


class PollTallyView(BaseModel):
    code: str
    votes: int


class PollResultView(BaseModel):
    decision: Literal["DECIDED", "NO_QUORUM", "NO_MAJORITY"]
    category: str | None
    who_decides: Literal["SYSTEM", "USERS"] | None
    reason: str | None
    executed_at: datetime
    category_tally: list[PollTallyView]
    who_decides_tally: list[PollTallyView]


class ClosedLobbyPollView(BaseModel):
    id: UUID
    lobby_id: UUID
    status: Literal["OPEN", "CLOSED", "EXECUTED"]
    opened_by: UUID
    opened_at: datetime
    closes_at: datetime
    duration_minutes: int
    options: list[PollOptionView]
    votes: list[PollVoteView]
    viewer: PollViewerView
    quorum: PollQuorumView
    result: PollResultView | None


class SelectCourtRequest(BaseModel):
    """``space_id`` é obrigatório quando a enquete decidiu por ``USERS``."""

    space_id: UUID | None = None


class CourtCandidateView(BaseModel):
    venue_id: UUID
    venue_name: str
    city: str | None
    space_id: UUID
    space_name: str
    is_public: bool
    price_cents: int
    price_per_seat_cents: int
    tickets_per_seat: int | None
    distance_km: float | None


class CourtListView(BaseModel):
    lobby_id: UUID
    category: str
    chooser: Literal["SYSTEM", "USERS"]
    items: list[CourtCandidateView]
    total: int


class CourtBookingView(BaseModel):
    id: UUID
    status: str
    seats: int
    price_cents: int
    tickets_per_seat: int | None


class ClosedLobbyCourtView(BaseModel):
    lobby_id: UUID
    status: str
    poll_id: UUID | None
    category: str | None
    chooser: Literal["SYSTEM", "USERS"] | None
    selected_at: datetime | None
    court: CourtCandidateView | None
    booking: CourtBookingView | None


class SettlementItemView(BaseModel):
    """Parte individual do rateio; só campos públicos do jogador."""

    user_id: UUID
    person: PersonView
    required_tickets: int
    paid_tickets: int
    status: str
    paid_at: datetime | None
    # ADR 0083: cota base, desconto recebido, cota final e badge. Mantém os
    # campos da 2B2 acima para não quebrar clientes existentes.
    base_tickets: int
    discount_tickets: int
    final_tickets: int
    sponsor_percent: int | None


class ClosedLobbySettlementView(BaseModel):
    lobby_id: UUID
    status: str
    payment_split: str
    payment_deadline: datetime | None
    total_tickets: int
    paid_tickets: int
    all_paid: bool
    booking_status: str | None
    confirmed: bool
    viewer: SettlementItemView
    items: list[SettlementItemView]


class ShareOfferCreateRequest(BaseModel):
    percent: int = Field(ge=1, le=100)


class ShareOfferView(BaseModel):
    id: UUID
    lobby_id: UUID
    user_id: UUID
    requested_percent: int
    effective_percent: int
    effective_tickets: int
    held_tickets: int
    status: str
    capped: bool
    created_at: datetime
    withdrawn_at: datetime | None


class ShareOfferResponse(BaseModel):
    offer: ShareOfferView
    settlement: ClosedLobbySettlementView


def _error(status_code: int, code: str, **extra: object) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, **extra})


def _share_idempotency_key(raw: str | None) -> str | None:
    if raw is None:
        return None
    key = raw.strip()
    if not key or len(key) > 120:
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_idempotency_key")
    return key


def _idempotency_error(
    exc: idempotency.IdempotencyConflict | idempotency.IdempotencyInProgress,
) -> HTTPException:
    if isinstance(exc, idempotency.IdempotencyConflict):
        return _error(status.HTTP_409_CONFLICT, "idempotency_conflict")
    return _error(status.HTTP_409_CONFLICT, "idempotency_in_progress")


def _service(session: Annotated[Session, Depends(get_session)]) -> ClosedLobbyService:
    return ClosedLobbyService(session)


def _formats(session: Session, ids: set[UUID]) -> dict[UUID, SportFormat]:
    if not ids:
        return {}
    return {
        row.id: row
        for row in session.scalars(select(SportFormat).where(SportFormat.id.in_(ids))).all()
    }


def _sports(session: Session, ids: set[UUID]) -> dict[UUID, Sport]:
    if not ids:
        return {}
    return {row.id: row for row in session.scalars(select(Sport).where(Sport.id.in_(ids))).all()}


def _people(session: Session, user_ids: set[UUID]) -> dict[UUID, PersonView]:
    """Campos públicos do jogador: nome, tag e foto. Nada além disso."""

    if not user_ids:
        return {}
    rows = session.execute(
        select(User.id, User.tag, UserProfile.display_name)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(User.id.in_(user_ids))
    ).all()
    avatars = avatar_urls_for(session, user_ids)
    return {
        user_id: PersonView(
            user_id=user_id,
            display_name=display_name,
            tag=tag,
            avatar_url=avatars.get(user_id),
        )
        for user_id, tag, display_name in rows
    }


def _counts(session: Session, lobby_ids: list[UUID]) -> dict[UUID, int]:
    if not lobby_ids:
        return {}
    rows = session.execute(
        select(ClosedLobbyParticipant.lobby_id, func.count(ClosedLobbyParticipant.id))
        .where(ClosedLobbyParticipant.lobby_id.in_(lobby_ids))
        .group_by(ClosedLobbyParticipant.lobby_id)
    ).all()
    return {lobby_id: int(count) for lobby_id, count in rows}


def _summary(
    session: Session,
    lobby: ClosedLobby,
    *,
    sport_format: SportFormat,
    sport: Sport,
    owner: PersonView,
    participant_count: int,
    ticket_cache: dict[int, int],
) -> ClosedLobbySummaryView:
    tickets_required: int | None = None
    if lobby.court_type == "PRIVATE":
        if sport_format.team_size not in ticket_cache:
            try:
                ticket_cache[sport_format.team_size] = minimum_tickets_for_format(
                    session,
                    sport_format.team_size,
                )
            except TicketRuleUnavailable:
                ticket_cache[sport_format.team_size] = 0
        tickets_required = ticket_cache[sport_format.team_size] or None
    return ClosedLobbySummaryView(
        id=lobby.id,
        type="closed",
        court_type=lobby.court_type,
        payment_split=lobby.payment_split,
        status=lobby.status,
        queue_join_mode=lobby.queue_join_mode,
        level=lobby.level,
        scheduled_start_at=lobby.scheduled_start_at,
        scheduled_end_at=lobby.scheduled_end_at,
        duration_minutes=lobby.duration_minutes,
        min_players=lobby.min_players,
        max_players=lobby.max_players,
        participant_count=participant_count,
        spots_left=max(0, lobby.max_players - participant_count),
        tickets_required_min=tickets_required,
        sport=SportView(id=sport.id, slug=sport.slug, name=sport.name),
        format=FormatView(
            id=sport_format.id,
            slug=sport_format.slug,
            name=sport_format.name,
            team_size=sport_format.team_size,
            total_participants=sport_format.total_participants,
        ),
        owner=owner,
    )


def _summaries(
    session: Session,
    lobbies: list[ClosedLobby],
) -> list[ClosedLobbySummaryView]:
    formats = _formats(session, {lobby.format_id for lobby in lobbies})
    sports = _sports(session, {row.sport_id for row in formats.values()})
    people = _people(session, {lobby.owner_id for lobby in lobbies})
    counts = _counts(session, [lobby.id for lobby in lobbies])
    ticket_cache: dict[int, int] = {}
    return [
        _summary(
            session,
            lobby,
            sport_format=formats[lobby.format_id],
            sport=sports[formats[lobby.format_id].sport_id],
            owner=people[lobby.owner_id],
            participant_count=counts.get(lobby.id, 0),
            ticket_cache=ticket_cache,
        )
        for lobby in lobbies
    ]


def lobby_summaries(
    session: Session,
    lobbies: list[ClosedLobby],
) -> list[ClosedLobbySummaryView]:
    """Resumo público reutilizável por outros endpoints (ex.: sugestões)."""

    return _summaries(session, lobbies)


def _detail(
    session: Session,
    service: ClosedLobbyService,
    lobby: ClosedLobby,
    *,
    viewer_id: UUID,
) -> ClosedLobbyDetailView:
    summary = _summaries(session, [lobby])[0]
    participants = service.participants(lobby.id)
    people = _people(session, {row.user_id for row in participants})
    member_ids = {row.user_id for row in participants}
    return ClosedLobbyDetailView(
        **summary.model_dump(),
        participants=[people[row.user_id] for row in participants],
        viewer=ViewerStateView(
            is_owner=lobby.owner_id == viewer_id,
            is_member=viewer_id in member_ids,
        ),
        tickets_balance=ticket_balance(session, viewer_id),
    )


def _join_request_view(
    session: Session,
    request: ClosedLobbyJoinRequest,
) -> JoinRequestView:
    person = _people(session, {request.user_id})[request.user_id]
    return JoinRequestView(
        id=request.id,
        lobby_id=request.lobby_id,
        user_id=request.user_id,
        status=cast(JoinRequestStatus, request.status),
        created_at=ensure_utc(request.created_at),
        decided_at=ensure_utc(request.decided_at) if request.decided_at else None,
        decided_by=request.decided_by,
        person=person,
    )


def _poll_state(poll: ClosedLobbyPoll, now: datetime) -> Literal["OPEN", "CLOSED", "EXECUTED"]:
    """Estado observável: a janela vencida aparece como ``CLOSED``."""

    if poll.status == "EXECUTED":
        return "EXECUTED"
    if ensure_utc(now) < ensure_utc(poll.closes_at):
        return "OPEN"
    return "CLOSED"


def _poll_view(
    session: Session,
    service: ClosedLobbyService,
    poll: ClosedLobbyPoll,
    *,
    lobby: ClosedLobby,
    viewer_id: UUID,
) -> ClosedLobbyPollView:
    """Estado da rodada sem expor saldo ou motivo individual de terceiros."""

    now = utcnow()
    state = _poll_state(poll, now)
    balance = ticket_balance(session, viewer_id, now=now)
    options = service.poll_options(poll.id)
    ballots = service.poll_votes(poll.id)
    people = _people(session, {ballot.user_id for ballot in ballots})

    option_views = [
        PollOptionView(
            code=option.code,
            label=option.label,
            tickets_per_seat=option.tickets_per_seat,
            is_public=option.code == PUBLIC_CATEGORY,
            is_eligible=(option.code == PUBLIC_CATEGORY or balance >= option.tickets_per_seat),
        )
        for option in options
    ]
    vote_views = [
        PollVoteView(
            user_id=ballot.user_id,
            display_name=people[ballot.user_id].display_name,
            tag=people[ballot.user_id].tag,
            avatar_url=people[ballot.user_id].avatar_url,
            category=ballot.category_code,
            who_decides=cast(Literal["SYSTEM", "USERS"], ballot.who_decides),
            voted_at=ensure_utc(ballot.updated_at),
        )
        for ballot in ballots
    ]

    if poll.status == "EXECUTED":
        category_votes = poll.category_votes or 0
        who_votes = poll.who_decides_votes or 0
        quorum_met = poll.decision != "NO_QUORUM"
    else:
        category_votes = len(ballots)
        who_votes = len(ballots)
        quorum_met = category_votes >= poll.category_quorum and who_votes >= poll.who_decides_quorum

    result: PollResultView | None = None
    if poll.status == "EXECUTED" and poll.decision is not None and poll.executed_at is not None:
        category_tally = poll.category_tally or {}
        who_tally = poll.who_decides_tally or {}
        result = PollResultView(
            decision=cast(Literal["DECIDED", "NO_QUORUM", "NO_MAJORITY"], poll.decision),
            category=poll.winning_category,
            who_decides=cast(Literal["SYSTEM", "USERS"] | None, poll.winning_who_decides),
            reason=poll.reason,
            executed_at=ensure_utc(poll.executed_at),
            category_tally=[
                PollTallyView(code=option.code, votes=int(category_tally.get(option.code, 0)))
                for option in options
            ],
            who_decides_tally=[
                PollTallyView(code=code, votes=int(who_tally.get(code, 0)))
                for code in ("SYSTEM", "USERS")
            ],
        )

    return ClosedLobbyPollView(
        id=poll.id,
        lobby_id=poll.lobby_id,
        status=state,
        opened_by=poll.opened_by,
        opened_at=ensure_utc(poll.opened_at),
        closes_at=ensure_utc(poll.closes_at),
        duration_minutes=int(
            (ensure_utc(poll.closes_at) - ensure_utc(poll.opened_at)).total_seconds() // 60
        ),
        options=option_views,
        votes=vote_views,
        viewer=PollViewerView(
            is_owner=lobby.owner_id == viewer_id,
            can_vote=state == "OPEN" and service.poll_eligible(poll.id, viewer_id),
            tickets_balance=balance,
            eligible_categories={
                option.code: (option.code == PUBLIC_CATEGORY or balance >= option.tickets_per_seat)
                for option in options
            },
        ),
        quorum=PollQuorumView(
            eligible_participants=poll.participant_count,
            category_eligible=poll.category_eligible_count,
            category_quorum=poll.category_quorum,
            who_decides_quorum=poll.who_decides_quorum,
            category_votes=category_votes,
            who_decides_votes=who_votes,
            quorum_met=quorum_met,
        ),
        result=result,
    )


def _price_per_seat(price_cents: int, seats: int) -> int:
    if seats <= 0:
        return price_cents
    return (price_cents + seats - 1) // seats


def _candidate_view(candidate: CourtCandidate, *, seats: int) -> CourtCandidateView:
    return CourtCandidateView(
        venue_id=candidate.venue.id,
        venue_name=candidate.venue.name,
        city=candidate.venue.city,
        space_id=candidate.space.id,
        space_name=candidate.space.name,
        is_public=candidate.is_public,
        price_cents=candidate.price_cents,
        price_per_seat_cents=_price_per_seat(candidate.price_cents, seats),
        tickets_per_seat=candidate.tickets_per_seat,
        distance_km=candidate.distance_km,
    )


def _court_view(
    session: Session,
    lobby: ClosedLobby,
    poll: ClosedLobbyPoll | None,
    booking: Booking | None,
    *,
    participant_count: int,
) -> ClosedLobbyCourtView:
    """Estado da quadra; preço e tickets são informativos e não debitam nada."""

    category = lobby.band_code
    chooser = lobby.court_chooser
    if category is None and poll is not None and poll.status == "EXECUTED":
        category = poll.winning_category
    if chooser is None and poll is not None and poll.status == "EXECUTED":
        chooser = poll.winning_who_decides

    court: CourtCandidateView | None = None
    price_cents = 0
    tickets_per_seat: int | None = None
    seats = participant_count
    if booking is not None:
        price_cents = booking.price_cents
        tickets_per_seat = booking.tickets_per_seat
        seats = booking.seats

    if lobby.venue_id is not None and lobby.space_id is not None:
        venue = session.get(OrganizationVenue, lobby.venue_id)
        space = session.get(VenueSpace, lobby.space_id)
        organization = (
            session.get(Organization, venue.organization_id) if venue is not None else None
        )
        if venue is not None and space is not None:
            is_public = bool(
                organization is not None and organization.is_platform and venue.is_public
            )
            court = CourtCandidateView(
                venue_id=venue.id,
                venue_name=venue.name,
                city=venue.city,
                space_id=space.id,
                space_name=space.name,
                is_public=is_public,
                price_cents=price_cents,
                price_per_seat_cents=_price_per_seat(price_cents, seats),
                tickets_per_seat=tickets_per_seat,
                distance_km=None,
            )

    booking_view: CourtBookingView | None = None
    if booking is not None:
        booking_view = CourtBookingView(
            id=booking.id,
            status=booking.status,
            seats=seats,
            price_cents=price_cents,
            tickets_per_seat=tickets_per_seat,
        )

    return ClosedLobbyCourtView(
        lobby_id=lobby.id,
        status=lobby.status,
        poll_id=(
            lobby.poll_id
            if lobby.poll_id is not None
            else (poll.id if poll is not None and poll.status == "EXECUTED" else None)
        ),
        category=category,
        chooser=cast(Literal["SYSTEM", "USERS"] | None, chooser),
        selected_at=ensure_utc(lobby.court_selected_at) if lobby.court_selected_at else None,
        court=court,
        booking=booking_view,
    )


def _settlement_view(
    session: Session,
    lobby: ClosedLobby,
    rows: list[ClosedLobbySettlement],
    *,
    viewer_id: UUID,
) -> ClosedLobbySettlementView:
    """Rateio do lobby: o dono vê todos; o participante vê o próprio."""

    allocation = ClosedLobbyService(session).share_allocation(lobby)
    people = _people(session, {row.user_id for row in rows})
    items: list[SettlementItemView] = []
    for row in rows:
        active = row.status != "KICKED"
        discount = allocation.discounts.get(row.user_id, 0) if active else 0
        sponsor_percent = (allocation.sponsor_percent(row.user_id) if active else 0) or None
        items.append(
            SettlementItemView(
                user_id=row.user_id,
                person=people[row.user_id],
                required_tickets=row.required_tickets,
                paid_tickets=row.paid_tickets,
                status=row.status,
                paid_at=ensure_utc(row.paid_at) if row.paid_at else None,
                base_tickets=allocation.base_shares.get(row.user_id, 0) if active else 0,
                discount_tickets=discount,
                final_tickets=row.required_tickets,
                sponsor_percent=sponsor_percent,
            )
        )
    viewer_item = next(
        (item for item in items if item.user_id == viewer_id),
        None,
    )
    if viewer_item is None:
        raise _error(status.HTTP_404_NOT_FOUND, "settlement_not_found")
    active_rows = [item for item in items if item.status != "KICKED"]
    booking = session.get(Booking, lobby.booking_id) if lobby.booking_id else None
    frozen_total = (
        booking.tickets_per_seat * booking.seats
        if booking is not None and booking.tickets_per_seat is not None
        else sum(item.required_tickets for item in active_rows)
    )
    paid_tickets = sum(item.paid_tickets for item in active_rows)
    return ClosedLobbySettlementView(
        lobby_id=lobby.id,
        status=lobby.status,
        payment_split=lobby.payment_split,
        payment_deadline=(ensure_utc(lobby.payment_deadline) if lobby.payment_deadline else None),
        total_tickets=frozen_total,
        paid_tickets=paid_tickets,
        all_paid=bool(active_rows)
        and paid_tickets >= frozen_total
        and all(item.status in {"PAID", "WAIVED"} for item in active_rows),
        booking_status=booking.status if booking is not None else None,
        confirmed=lobby.status == "CONFIRMED",
        viewer=viewer_item,
        items=items if lobby.owner_id == viewer_id else [viewer_item],
    )


def _share_offer_view(
    offer: ClosedLobbyShareOffer,
    total_tickets: int,
) -> ShareOfferView:
    return ShareOfferView(
        id=offer.id,
        lobby_id=offer.lobby_id,
        user_id=offer.user_id,
        requested_percent=offer.requested_percent,
        effective_percent=offer.effective_percent,
        effective_tickets=offer.effective_tickets,
        held_tickets=offer.held_tickets,
        status=offer.status,
        capped=offer.effective_tickets < requested_tickets(total_tickets, offer.requested_percent),
        created_at=ensure_utc(offer.created_at),
        withdrawn_at=(ensure_utc(offer.withdrawn_at) if offer.withdrawn_at is not None else None),
    )


def _raise_known(exc: ClosedLobbyError) -> HTTPException:
    """Mapeia os erros de domínio para o contrato HTTP."""

    if isinstance(exc, LobbyKeyRequiredError):
        return _error(status.HTTP_409_CONFLICT, "lobby_key_required")
    if isinstance(exc, ActiveLobbyExists):
        return _error(status.HTTP_409_CONFLICT, "active_lobby_exists")
    if isinstance(exc, InvalidFormat):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_format")
    if isinstance(exc, InvalidStartTime):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_start_time")
    if isinstance(exc, LobbyNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "closed_lobby_not_found")
    if isinstance(exc, AlreadyJoined):
        return _error(status.HTTP_409_CONFLICT, "already_joined")
    if isinstance(exc, LobbyFull):
        return _error(status.HTTP_409_CONFLICT, "lobby_full")
    if isinstance(exc, LobbyCancelled):
        return _error(status.HTTP_409_CONFLICT, "lobby_cancelled")
    if isinstance(exc, LobbyNotOpen):
        return _error(status.HTTP_409_CONFLICT, "lobby_not_open")
    if isinstance(exc, NotMember):
        return _error(status.HTTP_404_NOT_FOUND, "not_member")
    if isinstance(exc, OwnerCannotLeave):
        return _error(status.HTTP_409_CONFLICT, "owner_cannot_leave")
    if isinstance(exc, NotOwner):
        return _error(status.HTTP_403_FORBIDDEN, "not_lobby_owner")
    if isinstance(exc, CannotCancelConfirmed):
        return _error(status.HTTP_409_CONFLICT, "confirmed_lobby")
    if isinstance(exc, ApprovalRequired):
        return _error(status.HTTP_409_CONFLICT, "approval_required")
    if isinstance(exc, JoinModeNotApproval):
        return _error(status.HTTP_409_CONFLICT, "join_mode_not_approval")
    if isinstance(exc, JoinRequestNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "join_request_not_found")
    if isinstance(exc, JoinRequestAlreadyPending):
        return _error(status.HTTP_409_CONFLICT, "join_request_already_pending")
    if isinstance(exc, JoinRequestNotPending):
        return _error(status.HTTP_409_CONFLICT, "join_request_not_pending")
    if isinstance(exc, InvalidQueueJoinMode):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_queue_join_mode")
    if isinstance(exc, PollNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "poll_not_found")
    if isinstance(exc, PollAlreadyActive):
        return _error(status.HTTP_409_CONFLICT, "poll_already_active")
    if isinstance(exc, PollNeedsParticipants):
        return _error(status.HTTP_409_CONFLICT, "poll_needs_participants")
    if isinstance(exc, PollNotOpen):
        return _error(status.HTTP_409_CONFLICT, "poll_not_open")
    if isinstance(exc, PollWindowClosed):
        return _error(status.HTTP_409_CONFLICT, "poll_window_closed")
    if isinstance(exc, PollWindowOpen):
        return _error(status.HTTP_409_CONFLICT, "poll_window_open")
    if isinstance(exc, PollNotEligible):
        return _error(status.HTTP_403_FORBIDDEN, "poll_not_eligible")
    if isinstance(exc, InvalidPollCategory):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_poll_category")
    if isinstance(exc, PollNotExecuted):
        return _error(status.HTTP_409_CONFLICT, "poll_not_executed")
    if isinstance(exc, PollWithoutCategory):
        return _error(status.HTTP_409_CONFLICT, "poll_without_category")
    if isinstance(exc, CourtNotSelectable):
        return _error(status.HTTP_409_CONFLICT, "court_not_selectable")
    if isinstance(exc, CourtAlreadySelected):
        return _error(status.HTTP_409_CONFLICT, "court_already_selected")
    if isinstance(exc, CourtNeedsParticipants):
        return _error(status.HTTP_409_CONFLICT, "court_needs_participants")
    if isinstance(exc, CourtSpaceUnavailable):
        return _error(status.HTTP_409_CONFLICT, "court_space_unavailable")
    if isinstance(exc, CourtSpaceOutOfCategory):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "court_space_out_of_category")
    if isinstance(exc, InvalidCourtChoice):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_court_choice")
    if isinstance(exc, SettlementNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "settlement_not_found")
    if isinstance(exc, SettlementNotPending):
        return _error(status.HTTP_409_CONFLICT, "settlement_not_pending")
    if isinstance(exc, SettlementNotAvailable):
        return _error(status.HTTP_409_CONFLICT, "settlement_not_available")
    if isinstance(exc, CannotKickOwner):
        return _error(status.HTTP_409_CONFLICT, "cannot_kick_owner")
    if isinstance(exc, KickTargetNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "participant_not_found")
    if isinstance(exc, SettlementBookingConflict):
        return _error(
            status.HTTP_409_CONFLICT,
            "settlement_booking_conflict",
            reason=exc.code,
        )
    if isinstance(exc, ShareOfferNotAvailable):
        return _error(status.HTTP_409_CONFLICT, "share_offer_not_available")
    if isinstance(exc, ShareOfferWindowClosed):
        return _error(status.HTTP_409_CONFLICT, "share_offer_window_closed")
    if isinstance(exc, InvalidShareOfferStep):
        return _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "share_offer_invalid_step")
    if isinstance(exc, ShareOfferAboveCap):
        return _error(
            status.HTTP_409_CONFLICT,
            "share_offer_above_cap",
            max_tickets=exc.max_tickets,
        )
    if isinstance(exc, ShareOfferNotFound):
        return _error(status.HTTP_404_NOT_FOUND, "share_offer_not_found")
    if isinstance(exc, ShareOfferNotActive):
        return _error(status.HTTP_409_CONFLICT, "share_offer_not_active")
    if isinstance(exc, TicketRuleUnavailable):
        return _error(status.HTTP_409_CONFLICT, "tickets_rule_unavailable")
    if isinstance(exc, InsufficientTickets):
        return _error(
            status.HTTP_409_CONFLICT,
            "insufficient_tickets",
            required=exc.required,
            available=exc.available,
            missing=exc.missing,
        )
    return _error(status.HTTP_400_BAD_REQUEST, "closed_lobby_error")


@router.post("", response_model=ClosedLobbyDetailView, status_code=status.HTTP_201_CREATED)
def create_closed_lobby(
    payload: CreateClosedLobbyRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Cria o lobby fechado; ``AUTO``/``APPROVAL`` reserva uma Chave de Lobby."""

    try:
        lobby = service.create(
            current.user_id,
            format_id=payload.format_id,
            court_type=payload.court_type,
            payment_split=payload.payment_split,
            level=payload.level,
            scheduled_start_at=payload.scheduled_start_at,
            duration_minutes=payload.duration_minutes,
            queue_join_mode=payload.queue_join_mode,
        )
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.get("", response_model=ClosedLobbyListView)
def list_closed_lobbies(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
    sport_id: Annotated[UUID | None, Query()] = None,
    format_id: Annotated[UUID | None, Query()] = None,
    court_type: Annotated[CourtType | None, Query()] = None,
    level: Annotated[Level | None, Query()] = None,
    queue_join_mode: Annotated[QueueJoinMode | None, Query()] = None,
    starts_after: Annotated[datetime | None, Query()] = None,
    starts_before: Annotated[datetime | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ClosedLobbyListView:
    """Busca paginada de lobbies abertos, sem cancelados nem já encerrados."""

    lobbies, total = service.search(
        sport_id=sport_id,
        format_id=format_id,
        court_type=court_type,
        level=level,
        queue_join_mode=queue_join_mode,
        starts_after=starts_after,
        starts_before=starts_before,
        limit=limit,
        offset=offset,
    )
    return ClosedLobbyListView(
        items=_summaries(session, lobbies),
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{lobby_id}", response_model=ClosedLobbyDetailView)
def get_closed_lobby(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Detalhe para ver antes de entrar, com participantes públicos."""

    try:
        lobby = service.get(lobby_id)
    except LobbyNotFound as exc:
        raise _raise_known(exc) from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.post("/{lobby_id}/join", response_model=ClosedLobbyDetailView)
def join_closed_lobby(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Entra sem consumir tickets; exige o saldo mínimo do formato.

    Lobby em ``APPROVAL`` não aceita entrada direta: use ``join-requests``.
    """

    try:
        lobby = service.join(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "already_joined") from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.patch("/{lobby_id}", response_model=ClosedLobbyDetailView)
def update_closed_lobby(
    lobby_id: UUID,
    payload: UpdateClosedLobbyRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """O dono altera o modo de entrada pela fila enquanto ``OPEN``/``FULL``."""

    try:
        lobby = service.set_queue_join_mode(
            lobby_id,
            current.user_id,
            payload.queue_join_mode,
        )
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.post(
    "/{lobby_id}/join-requests",
    response_model=JoinRequestView,
    status_code=status.HTTP_201_CREATED,
)
def request_closed_lobby_join(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> JoinRequestView:
    """Jogador pede entrada em lobby ``APPROVAL``; o dono decide depois."""

    try:
        request = service.request_join(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "join_request_already_pending") from None
    return _join_request_view(session, request)


@router.get("/{lobby_id}/join-requests", response_model=list[JoinRequestView])
def list_closed_lobby_join_requests(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
    request_status: Annotated[JoinRequestStatus | None, Query(alias="status")] = None,
) -> list[JoinRequestView]:
    """O dono lista todos os pedidos; o jogador lista apenas os próprios."""

    try:
        requests = service.join_requests(lobby_id, current.user_id, status=request_status)
    except ClosedLobbyError as exc:
        raise _raise_known(exc) from None
    return [_join_request_view(session, request) for request in requests]


@router.delete(
    "/{lobby_id}/join-requests/{request_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def cancel_closed_lobby_join_request(
    lobby_id: UUID,
    request_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> None:
    """O próprio jogador retira o pedido pendente."""

    try:
        service.cancel_join_request(lobby_id, request_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None


@router.post(
    "/{lobby_id}/join-requests/{request_id}/approve",
    response_model=ClosedLobbyDetailView,
)
def approve_closed_lobby_join_request(
    lobby_id: UUID,
    request_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Dono aprova; aprovar ocupa a vaga e respeita limite/saldo."""

    try:
        service.approve_join_request(lobby_id, request_id, current.user_id)
        lobby = service.get(lobby_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "already_joined") from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.post(
    "/{lobby_id}/join-requests/{request_id}/decline",
    response_model=JoinRequestView,
)
def decline_closed_lobby_join_request(
    lobby_id: UUID,
    request_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> JoinRequestView:
    """Dono recusa o pedido sem ocupar vaga."""

    try:
        request = service.decline_join_request(lobby_id, request_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _join_request_view(session, request)


@router.post("/{lobby_id}/leave", response_model=ClosedLobbyDetailView)
def leave_closed_lobby(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Sai do lobby enquanto ``OPEN``/``FULL``; ``CONFIRMED`` é imutável."""

    try:
        lobby = service.leave(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.post("/{lobby_id}/cancel", response_model=ClosedLobbyDetailView)
def cancel_closed_lobby(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Cancela o lobby; somente o dono, de forma idempotente, antes de confirmar."""

    try:
        lobby = service.cancel(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _detail(session, service, lobby, viewer_id=current.user_id)


@router.post(
    "/{lobby_id}/poll",
    response_model=ClosedLobbyPollView,
    status_code=status.HTTP_201_CREATED,
)
def open_closed_lobby_poll(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyPollView:
    """Abre a enquete por 10 min; dono, 2+ participantes e uma rodada por vez."""

    try:
        lobby = service.get(lobby_id)
        poll = service.open_poll(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "poll_already_active") from None
    return _poll_view(session, service, poll, lobby=lobby, viewer_id=current.user_id)


@router.get("/{lobby_id}/poll", response_model=ClosedLobbyPollView)
def get_closed_lobby_poll(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyPollView:
    """Estado da rodada com cédula, votos declarados e elegibilidade do viewer."""

    try:
        lobby = service.get(lobby_id)
        poll = service.poll_for_member(lobby_id, current.user_id)
    except ClosedLobbyError as exc:
        raise _raise_known(exc) from None
    return _poll_view(session, service, poll, lobby=lobby, viewer_id=current.user_id)


@router.post("/{lobby_id}/poll/vote", response_model=ClosedLobbyPollView)
def vote_closed_lobby_poll(
    lobby_id: UUID,
    payload: PollVoteRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyPollView:
    """Vota ou substitui o próprio voto dentro da janela, sem consumir tickets."""

    try:
        lobby = service.get(lobby_id)
        poll = service.vote(
            lobby_id,
            current.user_id,
            category=payload.category,
            who_decides=payload.who_decides,
        )
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _poll_view(session, service, poll, lobby=lobby, viewer_id=current.user_id)


@router.post("/{lobby_id}/poll/execute", response_model=ClosedLobbyPollView)
def execute_closed_lobby_poll(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyPollView:
    """Apura depois da janela; qualquer participante ativo, sem criar reserva."""

    try:
        lobby = service.get(lobby_id)
        poll = service.execute_poll(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _poll_view(session, service, poll, lobby=lobby, viewer_id=current.user_id)


@router.get("/{lobby_id}/courts", response_model=CourtListView)
def list_closed_lobby_courts(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> CourtListView:
    """Espaços disponíveis na categoria vencedora; somente participantes."""

    try:
        lobby, poll, candidates = service.available_courts(lobby_id, current.user_id)
    except ClosedLobbyError as exc:
        raise _raise_known(exc) from None
    seats = max(service.participant_count(lobby.id), 1)
    return CourtListView(
        lobby_id=lobby.id,
        category=poll.winning_category or "",
        chooser=cast(Literal["SYSTEM", "USERS"], poll.winning_who_decides),
        items=[_candidate_view(candidate, seats=seats) for candidate in candidates],
        total=len(candidates),
    )


@router.post("/{lobby_id}/court", response_model=ClosedLobbyCourtView)
def select_closed_lobby_court(
    lobby_id: UUID,
    payload: SelectCourtRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyCourtView:
    """Aplica o resultado da enquete e reserva a quadra, sem consumir tickets."""

    try:
        service.select_court(
            lobby_id,
            current.user_id,
            space_id=payload.space_id,
        )
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "court_already_selected") from None
    lobby, poll, booking = service.court_state(lobby_id, current.user_id)
    return _court_view(
        session,
        lobby,
        poll,
        booking,
        participant_count=max(service.participant_count(lobby_id), 1),
    )


@router.get("/{lobby_id}/court", response_model=ClosedLobbyCourtView)
def get_closed_lobby_court(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyCourtView:
    """Estado da quadra, do booking e do preço; leitura só para participantes."""

    try:
        lobby, poll, booking = service.court_state(lobby_id, current.user_id)
    except ClosedLobbyError as exc:
        raise _raise_known(exc) from None
    return _court_view(
        session,
        lobby,
        poll,
        booking,
        participant_count=max(service.participant_count(lobby_id), 1),
    )


@router.get("/{lobby_id}/settlement", response_model=ClosedLobbySettlementView)
def get_closed_lobby_settlement(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbySettlementView:
    """Rateio da quadra: o dono vê todos; o participante vê apenas o próprio."""

    try:
        lobby, rows = service.settlement_state(lobby_id, current.user_id)
    except ClosedLobbyError as exc:
        raise _raise_known(exc) from None
    return _settlement_view(session, lobby, rows, viewer_id=current.user_id)


@router.post("/{lobby_id}/settle", response_model=ClosedLobbySettlementView)
def settle_closed_lobby_share(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbySettlementView:
    """Participante quita a própria parte em tickets; idempotente se já paga."""

    try:
        service.settle(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    lobby, rows = service.settlement_state(lobby_id, current.user_id)
    return _settlement_view(session, lobby, rows, viewer_id=current.user_id)


@router.post(
    "/{lobby_id}/participants/{user_id}/kick",
    response_model=ClosedLobbySettlementView,
)
def kick_closed_lobby_participant(
    lobby_id: UUID,
    user_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbySettlementView:
    """Dono remove quem não pagou, redistribui o total e libera a vaga."""

    try:
        service.kick_participant(lobby_id, current.user_id, user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    lobby, rows = service.settlement_state(lobby_id, current.user_id)
    return _settlement_view(session, lobby, rows, viewer_id=current.user_id)


@router.post(
    "/{lobby_id}/share-offers",
    response_model=ShareOfferResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_closed_lobby_share_offer(
    lobby_id: UUID,
    payload: ShareOfferCreateRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> ShareOfferResponse | JSONResponse:
    """Participante oferece cobrir X% do custo total e reserva o extra.

    Sem aceite dos demais: a oferta vale na hora, com cap nas cotas alheias.
    O hold do extra é separado do consumo e aplicado no settle.
    """

    key = _share_idempotency_key(idempotency_key)
    scope = f"closed-lobbies.share-offers:{current.user_id}:{lobby_id}"
    request_hash = idempotency.payload_hash({"percent": payload.percent})
    try:
        stored = (
            idempotency.begin(session, scope=scope, key=key, request_hash=request_hash)
            if key is not None
            else None
        )
        if stored is not None:
            return JSONResponse(status_code=stored.status_code, content=stored.body)

        offer = service.create_share_offer(
            lobby_id,
            current.user_id,
            percent=payload.percent,
        )
        lobby, rows = service.settlement_state(lobby_id, current.user_id)
        settlement_view = _settlement_view(
            session,
            lobby,
            rows,
            viewer_id=current.user_id,
        )
        response = ShareOfferResponse(
            offer=_share_offer_view(offer, settlement_view.total_tickets),
            settlement=settlement_view,
        )
        if key is not None:
            idempotency.finish(
                session,
                scope=scope,
                key=key,
                status_code=status.HTTP_201_CREATED,
                body=response.model_dump(mode="json"),
            )
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except (idempotency.IdempotencyConflict, idempotency.IdempotencyInProgress) as exc:
        session.rollback()
        raise _idempotency_error(exc) from None
    return response


@router.delete(
    "/{lobby_id}/share-offers/{offer_id}",
    response_model=ShareOfferResponse,
)
def withdraw_closed_lobby_share_offer(
    lobby_id: UUID,
    offer_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> ShareOfferResponse | JSONResponse:
    """Retira a oferta antes do fechamento, devolve o hold e recalcula cotas."""

    key = _share_idempotency_key(idempotency_key)
    scope = f"closed-lobbies.share-offers.withdraw:{current.user_id}:{lobby_id}:{offer_id}"
    request_hash = idempotency.payload_hash({"lobby_id": str(lobby_id), "offer_id": str(offer_id)})
    try:
        stored = (
            idempotency.begin(session, scope=scope, key=key, request_hash=request_hash)
            if key is not None
            else None
        )
        if stored is not None:
            return JSONResponse(status_code=stored.status_code, content=stored.body)

        offer = service.withdraw_share_offer(lobby_id, current.user_id, offer_id)
        lobby, rows = service.settlement_state(lobby_id, current.user_id)
        settlement_view = _settlement_view(
            session,
            lobby,
            rows,
            viewer_id=current.user_id,
        )
        response = ShareOfferResponse(
            offer=_share_offer_view(offer, settlement_view.total_tickets),
            settlement=settlement_view,
        )
        if key is not None:
            idempotency.finish(
                session,
                scope=scope,
                key=key,
                status_code=status.HTTP_200_OK,
                body=response.model_dump(mode="json"),
            )
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    except (idempotency.IdempotencyConflict, idempotency.IdempotencyInProgress) as exc:
        session.rollback()
        raise _idempotency_error(exc) from None
    return response
