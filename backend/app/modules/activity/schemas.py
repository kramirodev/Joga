"""Contrato do read model de eventos de negócio."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ActivityEvent(BaseModel):
    """Evento de negócio normalizado e independente do módulo de origem."""

    id: str
    source: str
    type: str
    occurred_at: datetime
    summary: str
    entity_ids: list[str] = Field(default_factory=list)
    properties: dict[str, Any] = Field(default_factory=dict)


class ActivityEventPage(BaseModel):
    """Página ordenada por ``(occurred_at desc, id desc)``."""

    events: list[ActivityEvent]
    next_cursor: str | None = None


__all__ = ["ActivityEvent", "ActivityEventPage"]
