"""Presença online derivada do último heartbeat do usuário."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.identity.models import User

ONLINE_WINDOW = timedelta(minutes=3)


def online_user_ids(
    session: Session,
    user_ids: Iterable[UUID],
    now: datetime,
) -> set[UUID]:
    """IDs online entre ``user_ids``, em uma única consulta.

    Online é derivado de ``last_seen_at >= now - 3 min``; o instante exato
    nunca sai da API.
    """

    unique_ids = set(user_ids)
    if not unique_ids:
        return set()
    cutoff = now - ONLINE_WINDOW
    return set(
        session.scalars(
            select(User.id).where(
                User.id.in_(unique_ids),
                User.last_seen_at.is_not(None),
                User.last_seen_at >= cutoff,
            )
        ).all()
    )
