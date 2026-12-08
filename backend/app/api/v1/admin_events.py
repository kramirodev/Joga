"""Listagem administrativa de eventos de negócio (somente leitura).

Distinto de ``/admin/observability/events`` (logs técnicos): aqui ficam eventos
de domínio normalizados a partir de tabelas append-only do produto. Acesso
restrito ao ``platform_admin`` e toda consulta é registrada em ``audit_logs``.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.v1.admin_guards import require_platform_admin
from app.infrastructure.database.dependency import get_session
from app.modules.activity.queries import (
    SOURCE_TYPES,
    SUPPORTED_SOURCES,
    SUPPORTED_TYPES,
    ActivityFilters,
    InvalidCursor,
    decode_cursor,
    list_events,
)
from app.modules.activity.schemas import ActivityEventPage
from app.modules.identity.audit import record_audit
from app.modules.identity.sessions import AuthenticatedSession

router = APIRouter(prefix="/admin", tags=["admin-events"])

DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 100

FromQuery = Annotated[datetime | None, Query(alias="from")]
ToQuery = Annotated[datetime | None, Query(alias="to")]
SourceQuery = Annotated[str | None, Query(max_length=40)]
TypeQuery = Annotated[str | None, Query(alias="type", max_length=80)]
CursorQuery = Annotated[str | None, Query(max_length=512)]
LimitQuery = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


def _filters(
    *,
    source: str | None,
    event_type: str | None,
    from_at: datetime | None,
    to_at: datetime | None,
    entity_id: uuid.UUID | None,
) -> ActivityFilters:
    if source is not None and source not in SUPPORTED_SOURCES:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_source")
    if event_type is not None and event_type not in SUPPORTED_TYPES:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_type")
    if source is not None and event_type is not None and event_type not in SOURCE_TYPES[source]:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_type")
    if from_at is not None and to_at is not None and from_at > to_at:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_time_range")
    return ActivityFilters(
        source=source,
        type=event_type,
        from_at=from_at,
        to_at=to_at,
        entity_id=entity_id,
    )


def _filters_payload(filters: ActivityFilters) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "source": filters.source,
        "type": filters.type,
        "entity_id": str(filters.entity_id) if filters.entity_id is not None else None,
        "from_at": filters.from_at.isoformat() if filters.from_at is not None else None,
        "to_at": filters.to_at.isoformat() if filters.to_at is not None else None,
    }
    return {key: value for key, value in payload.items() if value is not None}


def _cursor(value: str | None) -> tuple[datetime, str] | None:
    if value is None:
        return None
    try:
        return decode_cursor(value)
    except InvalidCursor:
        raise _error(status.HTTP_400_BAD_REQUEST, "invalid_cursor") from None


def _audit_query(
    session: Session,
    admin: AuthenticatedSession,
    *,
    filters: ActivityFilters,
    count: int,
    limit: int,
    has_cursor: bool,
) -> None:
    record_audit(
        session,
        actor_user_id=admin.user_id,
        action="events.query",
        resource_type="events",
        resource_id=None,
        details={
            "filters": _filters_payload(filters),
            "count": count,
            "limit": limit,
            "has_cursor": has_cursor,
        },
    )
    session.commit()


@router.get("/events", response_model=ActivityEventPage)
def read_events(
    admin: Annotated[AuthenticatedSession, Depends(require_platform_admin)],
    session: Annotated[Session, Depends(get_session)],
    source: SourceQuery = None,
    event_type: TypeQuery = None,
    from_at: FromQuery = None,
    to_at: ToQuery = None,
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    cursor: CursorQuery = None,
    limit: LimitQuery = DEFAULT_PAGE_SIZE,
) -> ActivityEventPage:
    filters = _filters(
        source=source,
        event_type=event_type,
        from_at=from_at,
        to_at=to_at,
        entity_id=entity_id,
    )
    page = list_events(session, filters, limit=limit, cursor=_cursor(cursor))
    _audit_query(
        session,
        admin,
        filters=filters,
        count=len(page.events),
        limit=limit,
        has_cursor=cursor is not None,
    )
    return page


__all__ = ["router"]
