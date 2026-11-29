"""Endpoints do lobby fechado (ADR 0081, Fase 1).

Rotas autenticadas, independentes do matchmaking. O cliente nunca envia
status, contagem, preço ou rating: só escolhe formato, quadra, divisão de
pagamento, nível e horário. A resposta é sempre um resumo público; nenhum
dado de contato, CPF, localização ou MMR é exposto.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.infrastructure.database.dependency import get_session
from app.modules.avatar.models import UserAvatar
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyParticipant
from app.modules.closed_lobbies.service import (
    AlreadyJoined,
    CannotCancelConfirmed,
    ClosedLobbyError,
    ClosedLobbyService,
    EntitlementRequired,
    InsufficientTickets,
    InvalidFormat,
    InvalidStartTime,
    LobbyCancelled,
    LobbyFull,
    LobbyNotFound,
    LobbyNotOpen,
    NotMember,
    NotOwner,
    OwnerCannotLeave,
    TicketRuleUnavailable,
    minimum_tickets_for_format,
    ticket_balance,
)
from app.modules.identity.models import User
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.profile.models import Sport, SportFormat, UserProfile

router = APIRouter(prefix="/closed-lobbies", tags=["closed-lobbies"])

CourtType = Literal["PUBLIC", "PRIVATE"]
PaymentSplit = Literal["OWNER_100", "OWNER_50", "ALL"]
Level = Literal["beginner", "intermediate", "advanced"]

PUBLIC_AVATAR_URL = "/api/v1/users/{user_id}/avatar/content"


class CreateClosedLobbyRequest(BaseModel):
    format_id: UUID
    court_type: CourtType
    payment_split: PaymentSplit = "OWNER_100"
    level: Level | None = None
    scheduled_start_at: datetime
    duration_minutes: int | None = None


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


class ClosedLobbyDetailView(ClosedLobbySummaryView):
    participants: list[PersonView]
    viewer: ViewerStateView
    tickets_balance: int


class ClosedLobbyListView(BaseModel):
    items: list[ClosedLobbySummaryView]
    total: int
    limit: int
    offset: int


def _error(status_code: int, code: str, **extra: object) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, **extra})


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
    with_avatar = set(
        session.scalars(
            select(UserAvatar.user_id).where(
                UserAvatar.user_id.in_(user_ids),
                UserAvatar.storage_key.is_not(None),
            )
        ).all()
    )
    return {
        user_id: PersonView(
            user_id=user_id,
            display_name=display_name,
            tag=tag,
            avatar_url=(
                PUBLIC_AVATAR_URL.format(user_id=user_id) if user_id in with_avatar else None
            ),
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


def _raise_known(exc: ClosedLobbyError) -> HTTPException:
    """Mapeia os erros de domínio para o contrato HTTP."""

    if isinstance(exc, EntitlementRequired):
        return _error(status.HTTP_403_FORBIDDEN, "private_lobby_required")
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
    """Cria o lobby fechado; exige passe vigente com ``private_lobby``."""

    try:
        lobby = service.create(
            current.user_id,
            format_id=payload.format_id,
            court_type=payload.court_type,
            payment_split=payload.payment_split,
            level=payload.level,
            scheduled_start_at=payload.scheduled_start_at,
            duration_minutes=payload.duration_minutes,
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
    """Entra sem consumir tickets; exige o saldo mínimo do formato."""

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


@router.post("/{lobby_id}/leave", response_model=ClosedLobbyDetailView)
def leave_closed_lobby(
    lobby_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[ClosedLobbyService, Depends(_service)],
) -> ClosedLobbyDetailView:
    """Sai do lobby; o dono precisa cancelar, não sair."""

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
    """Cancela o lobby; somente o dono, de forma idempotente."""

    try:
        lobby = service.cancel(lobby_id, current.user_id)
        session.commit()
    except ClosedLobbyError as exc:
        session.rollback()
        raise _raise_known(exc) from None
    return _detail(session, service, lobby, viewer_id=current.user_id)
