"""Metadata v1 e eventos financeiros que faltavam (spec §3/backlog 3 e 4)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.catalog_v2.checkout import (
    activate_catalog_subscription,
)
from app.modules.catalog_v2.checkout import (
    create_subscription as create_catalog_subscription,
)
from app.modules.catalog_v2.seed import seed_catalog_v2
from app.modules.finance.events import (
    METADATA_SCHEMA_VERSION,
    METADATA_SCHEMA_VERSION_LEGACY,
    FinanceEventInvalid,
    metadata_version,
    record_event,
)
from app.modules.finance.models import EVENT_TYPES, FinanceEvent
from app.modules.identity.clock import utcnow
from app.modules.passes.service import (
    activate_subscription,
    create_subscription,
)
from app.modules.season.models import SeasonProgress
from app.modules.season.service import (
    DAILY_XP_CAP,
    award_xp,
    claim_level,
    close_expired_season,
    progress_for,
    seed_current_season,
    xp_day,
)
from tests.helpers_results import make_user

NEW_EVENT_METADATA = {
    "pass.renewed": {
        "plan_code": "mensal_40",
        "cycle_months": 1,
        "renewal_of": str(uuid.uuid4()),
    },
    "xp.capped": {
        "day": "2026-12-08",
        "xp_gross": 1_100,
        "xp_credited": 1_000,
        "cap": 1_000,
    },
    "season.closed": {
        "season": "2026-Q4",
        "starts_at": "2026-10-01T00:00:00+00:00",
        "ends_at": "2027-01-01T00:00:00+00:00",
        "closed_at": "2027-01-01T00:05:00+00:00",
        "participants": 0,
        "xp_total": 0,
        "claims": 0,
        "following_season": "2027-Q1",
    },
}


def events(session: Session, event_type: str) -> list[FinanceEvent]:
    return list(
        session.scalars(
            select(FinanceEvent)
            .where(FinanceEvent.event_type == event_type)
            .order_by(FinanceEvent.occurred_at.asc(), FinanceEvent.id.asc())
        ).all()
    )


def test_every_event_type_gets_schema_version(db_session: Session) -> None:
    for event_type in EVENT_TYPES:
        event = record_event(
            db_session,
            event_type,
            metadata=NEW_EVENT_METADATA.get(event_type),
            dedupe_key=f"v1:{event_type}",
        )
        assert event.event_metadata["schema_version"] == METADATA_SCHEMA_VERSION

    db_session.commit()
    stored = db_session.scalars(select(FinanceEvent)).all()
    assert len(stored) == len(EVENT_TYPES)
    assert all(item.event_metadata["schema_version"] == METADATA_SCHEMA_VERSION for item in stored)
    assert all(metadata_version(item.event_metadata) == METADATA_SCHEMA_VERSION for item in stored)


def test_legacy_event_without_schema_version_remains_readable(db_session: Session) -> None:
    legacy = FinanceEvent(
        event_type="payment.created",
        occurred_at=utcnow(),
        event_metadata={"sku": "ticket_pack"},
        source="api",
    )
    db_session.add(legacy)
    db_session.commit()

    stored = db_session.get(FinanceEvent, legacy.id)
    assert stored is not None
    assert "schema_version" not in stored.event_metadata
    assert metadata_version(stored.event_metadata) == METADATA_SCHEMA_VERSION_LEGACY


def test_metadata_v1_is_reserved_and_required(db_session: Session) -> None:
    with pytest.raises(FinanceEventInvalid):
        record_event(
            db_session,
            "payment.created",
            metadata={"schema_version": METADATA_SCHEMA_VERSION + 1},
            dedupe_key="v1:conflict",
        )
    with pytest.raises(FinanceEventInvalid):
        record_event(
            db_session,
            "xp.capped",
            metadata={"day": "2026-12-08"},
            dedupe_key="v1:missing",
        )


def test_pass_renewal_emits_renewed_once(db_session: Session) -> None:
    user_id = make_user(db_session)
    first = create_subscription(db_session, user_id, "mensal_40")
    activate_subscription(db_session, first.id)
    db_session.commit()
    assert len(events(db_session, "pass.subscribed")) == 1

    first.status = "expired"
    db_session.commit()
    assert first.status == "expired"

    second = create_subscription(db_session, user_id, "mensal_40")
    assert second.renewal_of_id == first.id
    activate_subscription(db_session, second.id)
    db_session.commit()

    renewed = events(db_session, "pass.renewed")
    assert len(renewed) == 1
    assert renewed[0].ref_id == second.id
    assert renewed[0].event_metadata["renewal_of"] == str(first.id)
    assert renewed[0].event_metadata["schema_version"] == METADATA_SCHEMA_VERSION
    assert len(events(db_session, "pass.subscribed")) == 1

    # Replay da ativação não duplica o evento.
    activate_subscription(db_session, second.id)
    db_session.commit()
    assert len(events(db_session, "pass.renewed")) == 1


def test_catalog_v2_renewal_emits_renewed_once(db_session: Session) -> None:
    seed_catalog_v2(db_session)
    user_id = make_user(db_session)
    first = create_catalog_subscription(
        db_session,
        user_id,
        plan_code="assinatura_mensal_20",
        payment_method="pix",
        installments=1,
    )
    activate_catalog_subscription(db_session, first.id)
    db_session.commit()
    assert len(events(db_session, "pass.subscribed")) == 1

    first.status = "expired"
    db_session.commit()

    second = create_catalog_subscription(
        db_session,
        user_id,
        plan_code="assinatura_mensal_20",
        payment_method="pix",
        installments=1,
    )
    activate_catalog_subscription(db_session, second.id)
    db_session.commit()

    renewed = events(db_session, "pass.renewed")
    assert len(renewed) == 1
    assert renewed[0].ref_id == second.id
    assert renewed[0].event_metadata["renewal_of"] == str(first.id)
    assert renewed[0].event_metadata["schema_version"] == METADATA_SCHEMA_VERSION
    assert len(events(db_session, "pass.subscribed")) == 1

    activate_catalog_subscription(db_session, second.id)
    db_session.commit()
    assert len(events(db_session, "pass.renewed")) == 1


def test_xp_cap_emits_one_event_per_day_and_does_not_duplicate(db_session: Session) -> None:
    user_id = make_user(db_session)
    season = seed_current_season(db_session)
    moment = utcnow()

    award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=DAILY_XP_CAP - 100,
        source="match",
        idempotency_key="xp:fill",
        now=moment,
    )
    award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=100,
        source="match",
        idempotency_key="xp:exact-cap",
        now=moment,
    )
    assert events(db_session, "xp.capped") == []

    record = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=1,
        source="match",
        idempotency_key="xp:over-cap",
        now=moment,
    )
    db_session.commit()

    capped = events(db_session, "xp.capped")
    assert len(capped) == 1
    assert capped[0].user_id == user_id
    assert capped[0].ref_id == season.id
    assert capped[0].event_metadata["day"] == xp_day(moment).isoformat()
    assert capped[0].event_metadata["xp_gross"] == DAILY_XP_CAP + 1
    assert capped[0].event_metadata["xp_credited"] == DAILY_XP_CAP
    assert capped[0].event_metadata["cap"] == DAILY_XP_CAP
    assert capped[0].event_metadata["schema_version"] == METADATA_SCHEMA_VERSION
    assert record.xp_total == DAILY_XP_CAP

    # Retry do crédito barrado e novo crédito no mesmo dia não duplicam o evento.
    replay = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=1,
        source="match",
        idempotency_key="xp:over-cap",
        now=moment,
    )
    awarded = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=50,
        source="match",
        idempotency_key="xp:over-cap-2",
        now=moment,
    )
    db_session.commit()

    assert replay.xp_total == DAILY_XP_CAP
    assert awarded.xp_total == DAILY_XP_CAP
    assert len(events(db_session, "xp.capped")) == 1
    stored = db_session.scalar(
        select(SeasonProgress).where(
            SeasonProgress.user_id == user_id,
            SeasonProgress.season_id == season.id,
        )
    )
    assert stored is not None and stored.xp_total == DAILY_XP_CAP


def test_admin_xp_is_outside_the_daily_cap(db_session: Session) -> None:
    user_id = make_user(db_session)
    season = seed_current_season(db_session)

    record = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=DAILY_XP_CAP + 500,
        source="admin",
        idempotency_key="xp:admin",
    )
    db_session.commit()

    assert record.xp_total == DAILY_XP_CAP + 500
    assert events(db_session, "xp.capped") == []


def test_season_closed_only_when_the_season_closes(db_session: Session) -> None:
    user_id = make_user(db_session)
    season = seed_current_season(db_session)
    progress = progress_for(db_session, user_id, season)
    progress.xp_total = 150 * 5
    progress.level = 5
    claim_level(db_session, user_id=user_id, season=season, level=5)
    db_session.commit()

    assert close_expired_season(db_session, now=datetime(2026, 12, 8, 12, 0, tzinfo=UTC)) is None
    db_session.commit()
    assert events(db_session, "season.closed") == []

    following = close_expired_season(db_session, now=datetime(2027, 1, 1, 0, 5, tzinfo=UTC))
    db_session.commit()

    closed = events(db_session, "season.closed")
    assert following is not None
    assert len(closed) == 1
    assert closed[0].ref_id == season.id
    assert closed[0].source == "worker"
    assert closed[0].event_metadata["season"] == season.code
    assert closed[0].event_metadata["participants"] == 1
    assert closed[0].event_metadata["xp_total"] == 150 * 5
    assert closed[0].event_metadata["claims"] == 1
    assert closed[0].event_metadata["free_tickets"] == 1
    assert closed[0].event_metadata["following_season"] == following.code
    assert closed[0].event_metadata["schema_version"] == METADATA_SCHEMA_VERSION

    assert close_expired_season(db_session, now=datetime(2027, 1, 1, 0, 5, tzinfo=UTC)) is None
    db_session.commit()
    assert len(events(db_session, "season.closed")) == 1
