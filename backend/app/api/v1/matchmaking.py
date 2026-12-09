"""Endpoints de fila de matchmaking."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.api.v1.closed_lobbies import ClosedLobbySummaryView, lobby_summaries
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.closed_lobbies.models import (
    ClosedLobby,
    ClosedLobbyJoinRequest,
    ClosedLobbyParticipant,
)
from app.modules.closed_lobbies.service import ClosedLobbyService, ticket_balance
from app.modules.identity.clock import ensure_utc
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.matchmaking.models import Lobby, QueueEntry
from app.modules.matchmaking.service import (
    AlreadyQueued,
    DuplicateSelection,
    InvalidCourtPreference,
    InvalidFormat,
    InvalidMode,
    MatchmakingService,
    ProfileSportRequired,
    RankedRestricted,
    RegionRequired,
)
from app.modules.venue_trust.scoring import BASE_SCORE
from app.modules.venue_trust.service import VenueTrustService

router = APIRouter(prefix="/matchmaking", tags=["matchmaking"])

Mode = Literal["casual", "ranked"]
DEFAULT_MODES: list[Mode] = ["casual"]


class EnqueueRequest(BaseModel):
    format_id: UUID
    mode: Mode = "casual"
    # Validado no serviço para devolver ``422 invalid_court_preference`` com o
    # mesmo ``detail.code`` do PUT e do item de ``selections[]``. ``level`` no
    # corpo continua ignorado: o nível vem do perfil.
    court_preference: str | None = None


class QueueSelection(BaseModel):
    """Par explícito ``format_id × mode`` da seleção da fila.

    ``level`` continua aceito por compatibilidade e é ignorado: o nível vem
    sempre do perfil esportivo. ``court_preference`` vale **só para este par**
    e, quando presente, vence o ``court_preference`` global do corpo e é
    gravado no perfil do formato (ADR 0067).
    """

    format_id: UUID
    mode: Mode
    level: str | None = None
    court_preference: str | None = None


class QueueReplaceRequest(BaseModel):
    """Seleção completa da fila.

    Duas formas, mutuamente exclusivas:

    - legado: ``formats × modes`` (produto cartesiano);
    - explícito: ``selections``, lista de pares, sem produto cartesiano.

    ``levels`` é legado aceito e ignorado (o nível vem do perfil). O
    ``court_preference`` global vale para os pares que não informarem o seu.
    """

    formats: list[UUID] = Field(default_factory=list, max_length=20)
    modes: list[Mode] = Field(default_factory=lambda: list(DEFAULT_MODES), max_length=2)
    levels: list[dict[str, Any]] = Field(default_factory=list, max_length=40)
    selections: list[QueueSelection] | None = Field(default=None, max_length=40)
    court_preference: str | None = None

    @field_validator("formats", "modes", mode="before")
    @classmethod
    def _dedupe(cls, value: object) -> object:
        """Deduplica antes dos limites, para repetição não virar 422."""
        if isinstance(value, list):
            return list(dict.fromkeys(value))
        return value


class LobbySummary(BaseModel):
    id: UUID
    mode: str
    court_preference: str
    scheduled_start_at: datetime
    scheduled_end_at: datetime
    duration_minutes: int


class ClosedLobbyQueueSummary(BaseModel):
    id: UUID
    format_id: UUID
    court_type: str
    queue_join_mode: str
    status: str
    scheduled_start_at: datetime
    scheduled_end_at: datetime
    duration_minutes: int


class QueueEntryResponse(BaseModel):
    id: UUID
    format_id: UUID
    mode: str
    court_preference: str
    level: str
    status: str
    radius_km: int
    created_at: datetime
    expires_at: datetime
    lobby: LobbySummary | None
    closed_lobby: ClosedLobbyQueueSummary | None = None


class LobbySuggestionView(ClosedLobbySummaryView):
    is_member: bool
    has_pending_request: bool
    can_auto_join: bool
    can_request_join: bool


class QueueStateResponse(BaseModel):
    # ``entry`` é o campo legado (última entrada waiting/matched) e continua
    # sendo devolvido para o app atual. ``entries`` lista todas as ``waiting``;
    # ``matched`` lista as partidas encontradas ainda agendadas (lobby
    # ``scheduled``), independentemente de o usuário ter voltado para a fila.
    entry: QueueEntryResponse | None
    entries: list[QueueEntryResponse] = Field(default_factory=list)
    matched: list[QueueEntryResponse] = Field(default_factory=list)


def build_matchmaking_service(session: Session, settings: Settings) -> MatchmakingService:
    """Constrói o serviço com os parâmetros vigentes da configuração."""

    return MatchmakingService(
        session,
        algorithm_version=settings.matchmaking_algorithm_version,
        max_radius_km=settings.matchmaking_max_radius_km,
        search_days=settings.matchmaking_search_days,
        slot_minutes=settings.matchmaking_slot_minutes,
        min_lead_minutes=settings.matchmaking_min_lead_minutes,
        queue_ttl_hours=settings.matchmaking_queue_ttl_hours,
        default_timezone=settings.default_timezone,
        trust_band_high_min=settings.matchmaking_trust_band_high_min,
        trust_band_medium_min=settings.matchmaking_trust_band_medium_min,
        trust_band_expand_minutes=settings.matchmaking_trust_band_expand_minutes,
        trust_band_any_minutes=settings.matchmaking_trust_band_any_minutes,
    )


def get_matchmaking_service(
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> MatchmakingService:
    return build_matchmaking_service(session, settings)


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


def _entry_response(session: Session, entry: QueueEntry) -> QueueEntryResponse:
    lobby = session.get(Lobby, entry.lobby_id) if entry.lobby_id else None
    closed_lobby = (
        session.get(ClosedLobby, entry.closed_lobby_id) if entry.closed_lobby_id else None
    )
    return QueueEntryResponse(
        id=entry.id,
        format_id=entry.format_id,
        mode=entry.mode,
        court_preference=entry.court_preference,
        level=entry.level,
        status=entry.status,
        radius_km=entry.radius_km,
        created_at=entry.created_at,
        expires_at=entry.expires_at,
        lobby=(
            LobbySummary(
                id=lobby.id,
                mode=lobby.mode,
                court_preference=lobby.court_preference,
                scheduled_start_at=lobby.scheduled_start_at,
                scheduled_end_at=lobby.scheduled_end_at,
                duration_minutes=lobby.duration_minutes,
            )
            if lobby is not None
            else None
        ),
        closed_lobby=(
            ClosedLobbyQueueSummary(
                id=closed_lobby.id,
                format_id=closed_lobby.format_id,
                court_type=closed_lobby.court_type,
                queue_join_mode=closed_lobby.queue_join_mode,
                status=closed_lobby.status,
                scheduled_start_at=closed_lobby.scheduled_start_at,
                scheduled_end_at=closed_lobby.scheduled_end_at,
                duration_minutes=closed_lobby.duration_minutes,
            )
            if closed_lobby is not None
            else None
        ),
    )


def _trust_ordered_suggestions(
    session: Session,
    lobbies: list[ClosedLobby],
) -> list[ClosedLobby]:
    """Aplica o score da quadra só como desempate estável entre compatíveis.

    Chamado apenas com ``venue_trust_enforcement_enabled`` ligado. Os critérios
    duros continuam sendo aplicados por ``suggestions`` (formato, janela,
    status, vaga). A chave primária existente de ``suggestions`` é
    ``scheduled_start_at``; este passo a preserva e usa o score somente quando
    o horário empata. Não remove nem relaxa candidato. Sem score próprio, o
    valor neutro é ``BASE_SCORE``.
    """

    venue_ids = {lobby.venue_id for lobby in lobbies if lobby.venue_id is not None}
    space_ids = {lobby.space_id for lobby in lobbies if lobby.space_id is not None}
    trust = VenueTrustService(session)
    venue_scores = trust.venue_scores(venue_ids)
    space_scores = trust.space_scores(space_ids)

    def score_for(lobby: ClosedLobby) -> float:
        if lobby.space_id is not None:
            space_score = space_scores.get(lobby.space_id)
            if space_score is not None:
                return space_score
        if lobby.venue_id is not None:
            aggregate = venue_scores.get(lobby.venue_id)
            if aggregate is not None and aggregate.has_own_score:
                return aggregate.score
        return BASE_SCORE

    return sorted(
        lobbies,
        key=lambda lobby: (
            ensure_utc(lobby.scheduled_start_at),
            -score_for(lobby),
            str(lobby.id),
        ),
    )


@router.get("/lobby-suggestions", response_model=list[LobbySuggestionView])
def lobby_suggestions(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    format_id: Annotated[UUID | None, Query()] = None,
    mode: Annotated[Mode, Query()] = "casual",
    starts_after: Annotated[datetime | None, Query()] = None,
    starts_before: Annotated[datetime | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> list[LobbySuggestionView]:
    """Lobbies fechados abertos à fila casual, do formato e da janela pedidos.

    Só ``AUTO`` e ``APPROVAL`` aparecem. ``AUTO`` pode encaixar direto;
    ``APPROVAL`` apenas sinaliza que o jogador pode pedir entrada. Ranqueada
    devolve lista vazia: lobby fechado nunca participa de ranqueada. O
    desempate por confiabilidade da quadra só vale com
    ``JOGA_VENUE_TRUST_ENFORCEMENT_ENABLED`` ligada (ADR 0090 §5.4, desligada
    por padrão); desligada, a ordem é a de ``suggestions``.
    """

    if mode != "casual":
        return []
    lobbies = ClosedLobbyService(session).suggestions(
        format_id=format_id,
        starts_after=starts_after,
        starts_before=starts_before,
        limit=limit,
    )
    if not lobbies:
        return []
    if settings.venue_trust_enforcement_enabled:
        lobbies = _trust_ordered_suggestions(session, lobbies)
    summaries = lobby_summaries(session, lobbies)
    lobby_ids = [lobby.id for lobby in lobbies]
    member_ids = set(
        session.scalars(
            select(ClosedLobbyParticipant.lobby_id).where(
                ClosedLobbyParticipant.lobby_id.in_(lobby_ids),
                ClosedLobbyParticipant.user_id == current.user_id,
            )
        ).all()
    )
    pending_ids = set(
        session.scalars(
            select(ClosedLobbyJoinRequest.lobby_id).where(
                ClosedLobbyJoinRequest.lobby_id.in_(lobby_ids),
                ClosedLobbyJoinRequest.user_id == current.user_id,
                ClosedLobbyJoinRequest.status == "PENDING",
            )
        ).all()
    )
    balance = ticket_balance(session, current.user_id)
    items: list[LobbySuggestionView] = []
    for summary in summaries:
        is_member = summary.id in member_ids
        pending = summary.id in pending_ids
        affordable = (
            summary.court_type == "PUBLIC"
            or summary.tickets_required_min is None
            or balance >= summary.tickets_required_min
        )
        can_join = affordable and not is_member and summary.spots_left > 0
        items.append(
            LobbySuggestionView(
                **summary.model_dump(),
                is_member=is_member,
                has_pending_request=pending,
                can_auto_join=can_join and summary.queue_join_mode == "AUTO",
                can_request_join=(
                    can_join and not pending and summary.queue_join_mode == "APPROVAL"
                ),
            )
        )
    return items


@router.post("/queue", response_model=QueueEntryResponse, status_code=status.HTTP_201_CREATED)
def enqueue(
    payload: EnqueueRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[MatchmakingService, Depends(get_matchmaking_service)],
) -> QueueEntryResponse:
    """Entra na fila casual ou ranqueada do formato escolhido.

    O nível vem sempre do perfil esportivo do formato. A quadra da entrada
    pode ser informada no corpo e vence a preferência do perfil; sem ela, vale
    o perfil. Sem perfil, a entrada é recusada.
    """
    try:
        entry = service.enqueue(
            current.user_id,
            payload.format_id,
            court_preference=payload.court_preference,
            mode=payload.mode,
        )
        session.commit()
    except InvalidMode:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_mode") from None
    except InvalidCourtPreference:
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_court_preference") from None
    except InvalidFormat:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_format") from None
    except ProfileSportRequired:
        raise _error(status.HTTP_409_CONFLICT, "profile_sport_required") from None
    except RegionRequired:
        raise _error(status.HTTP_409_CONFLICT, "region_required") from None
    except AlreadyQueued:
        raise _error(status.HTTP_409_CONFLICT, "already_queued") from None
    except RankedRestricted:
        raise _error(status.HTTP_403_FORBIDDEN, "ranked_restricted") from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "already_queued") from None
    session.refresh(entry)
    return _entry_response(session, entry)


def queue_state_view(
    session: Session,
    service: MatchmakingService,
    user_id: UUID,
) -> QueueStateResponse:
    entries = service.waiting_entries(user_id)
    latest = service.latest_entry(user_id)
    matched = service.matched_entries(user_id)
    return QueueStateResponse(
        entry=_entry_response(session, latest) if latest else None,
        entries=[_entry_response(session, entry) for entry in entries],
        matched=[_entry_response(session, entry) for entry in matched],
    )


@router.put("/queue", response_model=QueueStateResponse)
def replace_queue(
    payload: QueueReplaceRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[MatchmakingService, Depends(get_matchmaking_service)],
) -> QueueStateResponse:
    """Aplica a seleção de fila de forma atômica, preservando o que continua.

    Aceita duas formas mutuamente exclusivas: ``selections`` (lista explícita
    de pares ``format_id × mode``) ou o legado ``formats × modes``. Compara a
    seleção com as entradas ``waiting`` do usuário: par que permanece mantém a
    mesma linha (``id`` e ``created_at`` estáveis, então o tempo de espera não
    reinicia), par novo é criado e par removido é cancelado. Lista vazia cancela
    todas. O nível vem do perfil; a quadra do par vence o global, que vence o
    perfil.
    """
    has_explicit_selection = payload.selections is not None
    if has_explicit_selection and payload.model_fields_set & {"formats", "modes"}:
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "ambiguous_queue_selection")

    try:
        if payload.selections is not None:
            service.replace_targets(
                current.user_id,
                [(item.format_id, item.mode) for item in payload.selections],
                court_preference=payload.court_preference,
                court_preferences={
                    (item.format_id, item.mode): item.court_preference
                    for item in payload.selections
                    if item.court_preference is not None
                },
            )
        else:
            service.replace(
                current.user_id,
                payload.formats,
                payload.modes,
                court_preference=payload.court_preference,
            )
        session.commit()
    except DuplicateSelection:
        session.rollback()
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "duplicate_queue_selection") from None
    except InvalidCourtPreference:
        session.rollback()
        raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_court_preference") from None
    except InvalidMode:
        session.rollback()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_mode") from None
    except InvalidFormat:
        session.rollback()
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_format") from None
    except ProfileSportRequired:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "profile_sport_required") from None
    except RegionRequired:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "region_required") from None
    except RankedRestricted:
        session.rollback()
        raise _error(status.HTTP_403_FORBIDDEN, "ranked_restricted") from None
    except IntegrityError:
        session.rollback()
        raise _error(status.HTTP_409_CONFLICT, "queue_conflict") from None
    except Exception:
        session.rollback()
        raise
    return queue_state_view(session, service, current.user_id)


@router.get("/queue", response_model=QueueStateResponse)
def queue_state(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[MatchmakingService, Depends(get_matchmaking_service)],
) -> QueueStateResponse:
    """Estado atual da fila: entradas aguardando e partidas já encontradas."""
    return queue_state_view(session, service, current.user_id)


@router.delete("/queue", status_code=status.HTTP_204_NO_CONTENT)
def leave_queue(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    service: Annotated[MatchmakingService, Depends(get_matchmaking_service)],
) -> None:
    """Sai da fila ativa."""
    if not service.leave(current.user_id):
        raise _error(status.HTTP_404_NOT_FOUND, "not_queued")
    session.commit()
