"""Progresso de temporada, trilha e insígnias (ADR 0043)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.infrastructure.database.dependency import get_session
from app.modules.identity.clock import utcnow
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.passes.service import has_active_pass
from app.modules.season.insignias import list_player_insignias
from app.modules.season.models import Badge, Season, SeasonItem, SeasonTrackLevel
from app.modules.season.service import (
    MISSION_DEFINITIONS,
    ClaimError,
    SeasonNotFound,
    active_season,
    claim_level,
    claimed_levels,
    effective_streak,
    equip_badge,
    get_progress,
    level_for,
    list_badges,
    missions_for,
    progress_rules,
    rules_for,
    streak_for,
    tier_for,
    track_for,
    unequip_badge,
    week_start,
    xp_for_level,
)

router = APIRouter(prefix="/me/progress", tags=["season"])


class SeasonView(BaseModel):
    code: str
    starts_at: datetime
    ends_at: datetime


class StreakView(BaseModel):
    current: int
    best: int


class ProgressView(BaseModel):
    season: SeasonView
    xp_total: int
    level: int
    tier: str
    next_level_xp: int | None
    streak: StreakView


class TrackLevelView(BaseModel):
    level: int
    xp_required: int
    item_code: str | None
    item_name: str | None
    free_tickets: int
    track: str
    claimed: bool
    available: bool


class TrackView(BaseModel):
    season: SeasonView
    xp_total: int
    level: int
    has_pass: bool
    levels: list[TrackLevelView]


class BadgeView(BaseModel):
    badge_id: UUID
    code: str
    name: str
    kind: str
    equipped_slot: int | None
    awarded_at: datetime


class BadgeListResponse(BaseModel):
    badges: list[BadgeView]


class EquipRequest(BaseModel):
    badge_id: UUID
    slot: int


class InsigniaView(BaseModel):
    code: str
    name: str
    description: str
    criteria: str
    art_ref: str
    earned: bool
    season_code: str | None
    equipped_slot: int | None
    awarded_at: datetime | None
    # Id do badge equipável: o mesmo ``badge_id`` de /me/progress/badges e o
    # valor aceito por PUT /me/progress/badges/equip. ``None`` se bloqueada.
    badge_id: UUID | None


class InsigniaListResponse(BaseModel):
    insignias: list[InsigniaView]


def _season_view(season: Season) -> SeasonView:
    return SeasonView(
        code=season.code,
        starts_at=season.starts_at,
        ends_at=season.ends_at,
    )


def _require_season(session: Session, now: datetime) -> Season:
    try:
        return active_season(session, now)
    except SeasonNotFound:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "season_not_found"},
        ) from None


def _handle(exc: Exception) -> HTTPException:
    if isinstance(exc, ClaimError):
        code = exc.args[0] if exc.args else "claim_error"
        if code in {"level_not_found", "badge_not_owned", "slot_not_found"}:
            return HTTPException(status_code=404, detail={"code": code})
        if code == "pass_required":
            return HTTPException(status_code=403, detail={"code": code})
        return HTTPException(status_code=409, detail={"code": code})
    raise exc


def build_progress(
    session: Session,
    user_id: UUID,
    now: datetime,
) -> ProgressView | None:
    """View de XP/nível/streak da temporada ativa; ``None`` sem temporada.

    Regra única compartilhada por ``GET /me/progress`` e pelo bloco de
    progresso do bootstrap. Sem temporada ativa não cria linha de projeção.
    """

    try:
        season = active_season(session, now)
    except SeasonNotFound:
        return None
    progress = get_progress(session, user_id, season)
    xp_total = progress.xp_total if progress else 0
    rules = rules_for(session, season)
    xp_per_level, max_level = progress_rules(rules)
    level = level_for(xp_total, xp_per_level=xp_per_level, max_level=max_level)
    record = streak_for(session, user_id)

    return ProgressView(
        season=_season_view(season),
        xp_total=xp_total,
        level=level,
        tier=tier_for(level, rules=rules),
        next_level_xp=(
            None
            if level >= max_level
            else xp_for_level(level + 1, xp_per_level=xp_per_level, max_level=max_level)
        ),
        streak=StreakView(
            current=effective_streak(record, now),
            best=record.best_wins,
        ),
    )


@router.get("", response_model=ProgressView)
def read_progress(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> ProgressView:
    """XP, nível, tier e streak da temporada ativa. O cliente não escreve nada."""

    view = build_progress(session, current.user_id, utcnow())
    if view is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "season_not_found"},
        )
    return view


@router.get("/track", response_model=TrackView)
def read_track(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> TrackView:
    """Trilha da temporada com estado de cada nível."""

    season = _require_season(session, utcnow())
    progress = get_progress(session, current.user_id, season)
    xp_total = progress.xp_total if progress else 0
    claimed = claimed_levels(session, current.user_id, season)
    track = track_for(session, season)
    # O item é resolvido pelo código, não pela temporada: as temporadas novas
    # reaproveitam o catálogo existente e não devem perder nome/arte no app.
    codes = [row.item_code for row in track if row.item_code]
    items = (
        {
            item.code: item
            for item in session.scalars(select(SeasonItem).where(SeasonItem.code.in_(codes))).all()
        }
        if codes
        else {}
    )

    levels = []
    for row in track:
        item = items.get(row.item_code) if row.item_code else None
        levels.append(
            TrackLevelView(
                level=row.level,
                xp_required=row.xp_required,
                item_code=row.item_code,
                item_name=item.name if item else None,
                free_tickets=row.free_tickets,
                track=row.track,
                claimed=row.level in claimed,
                available=xp_total >= row.xp_required and row.level not in claimed,
            )
        )

    xp_per_level, max_level = progress_rules(rules_for(session, season))
    return TrackView(
        season=_season_view(season),
        xp_total=xp_total,
        level=level_for(xp_total, xp_per_level=xp_per_level, max_level=max_level),
        has_pass=has_active_pass(session, current.user_id, utcnow()),
        levels=levels,
    )


@router.post("/track/{level}/claim", response_model=TrackLevelView)
def claim_track_level(
    level: int,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> TrackLevelView:
    """Reivindica a recompensa do nível. Idempotente por nível."""

    season = _require_season(session, utcnow())
    try:
        _claim, item_code, free_tickets = claim_level(
            session,
            user_id=current.user_id,
            season=season,
            level=level,
            has_pass=has_active_pass(session, current.user_id, utcnow()),
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None

    row = session.get(SeasonTrackLevel, (season.id, level))
    item = (
        session.scalars(select(SeasonItem).where(SeasonItem.code == item_code)).first()
        if item_code
        else None
    )
    return TrackLevelView(
        level=level,
        xp_required=row.xp_required if row else 0,
        item_code=item_code,
        item_name=item.name if item else None,
        free_tickets=free_tickets,
        track=row.track if row else "free",
        claimed=True,
        available=False,
    )


@router.get("/insignias", response_model=InsigniaListResponse)
def read_insignias(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> InsigniaListResponse:
    """Coleção canônica completa, conquistada ou bloqueada, na ordem do produto.

    A arte vem do catálogo do servidor; o cliente não inventa nome, descrição
    nem critério. Nenhuma contagem de honras é exposta.
    """

    return InsigniaListResponse(
        insignias=[
            InsigniaView(
                code=row.insignia.code,
                name=row.insignia.name,
                description=row.insignia.description,
                criteria=row.insignia.criteria,
                art_ref=row.insignia.art_ref,
                earned=row.earned,
                season_code=row.season_code,
                equipped_slot=row.equipped_slot,
                awarded_at=row.awarded_at,
                badge_id=row.badge_id,
            )
            for row in list_player_insignias(session, current.user_id)
        ]
    )


@router.get("/badges", response_model=BadgeListResponse)
def read_badges(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> BadgeListResponse:
    """Insígnias do jogador. Até três podem ser equipadas no perfil."""

    return BadgeListResponse(
        badges=[
            BadgeView(
                badge_id=badge.id,
                code=badge.code,
                name=badge.name,
                kind=badge.kind,
                equipped_slot=record.equipped_slot,
                awarded_at=record.awarded_at,
            )
            for record, badge in list_badges(session, current.user_id)
        ]
    )


@router.put("/badges/equip", response_model=BadgeView)
def equip_player_badge(
    payload: EquipRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> BadgeView:
    """Equipa a insígnia em um dos três espaços do perfil."""

    try:
        record = equip_badge(
            session, user_id=current.user_id, badge_id=payload.badge_id, slot=payload.slot
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None

    badge = session.get(Badge, record.badge_id)
    return BadgeView(
        badge_id=record.badge_id,
        code=badge.code if badge else "",
        name=badge.name if badge else "",
        kind=badge.kind if badge else "",
        equipped_slot=record.equipped_slot,
        awarded_at=record.awarded_at,
    )


@router.delete("/badges/equip/{slot}", status_code=status.HTTP_204_NO_CONTENT)
def unequip_player_badge(
    slot: int,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> None:
    """Libera um espaço do perfil. Idempotente: espaço vazio responde 204.

    Só afeta as insígnias do próprio jogador. Slot fora de 1..3 é 404.
    """

    try:
        unequip_badge(session, user_id=current.user_id, slot=slot)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None


class MissionView(BaseModel):
    code: str
    progress: int
    target: int
    xp_reward: int
    completed: bool


class MissionListResponse(BaseModel):
    week_start: date
    missions: list[MissionView]


@router.get("/missions", response_model=MissionListResponse)
def read_missions(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> MissionListResponse:
    """Missões da semana corrente. O reset é uma linha nova por semana."""

    season = _require_season(session, utcnow())
    week = week_start(utcnow())
    rows = {
        row.mission_code: row
        for row in missions_for(session, user_id=current.user_id, season=season, week=week)
    }
    return MissionListResponse(
        week_start=week,
        missions=[
            MissionView(
                code=code,
                progress=rows[code].progress if code in rows else 0,
                target=target,
                xp_reward=xp_reward,
                completed=code in rows and rows[code].completed_at is not None,
            )
            for code, (target, xp_reward) in MISSION_DEFINITIONS.items()
        ],
    )
