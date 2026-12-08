"""Concorrência da qualificação de indicação (PostgreSQL).

Roda só com ``JOGA_TEST_DATABASE_URL``. Duas sessões qualificam o mesmo convite
ao mesmo tempo; o lock do convite deve produzir uma única transição e um único
crédito por lado.
"""

from __future__ import annotations

import os
import threading
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.infrastructure.database.base import Base
from app.modules.analytics.events import REFERRAL_CREDIT_GRANTED, REFERRAL_QUALIFIED
from app.modules.analytics.models import AnalyticsEvent
from app.modules.identity.models import User
from app.modules.lobby_keys.models import LobbyKey
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby
from app.modules.referrals.models import ReferralInvite
from app.modules.referrals.service import (
    create_invite,
    ensure_code,
    qualify_for_finalized_match,
)
from app.modules.season.service import seed_current_season
from tests.helpers_results import make_format

TEST_DATABASE_URL = os.environ.get("JOGA_TEST_DATABASE_URL")
SCHEMA = "referral_qualification_test"
NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
START = NOW - timedelta(hours=2)
END = NOW - timedelta(hours=1)

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="JOGA_TEST_DATABASE_URL não definido; teste de concorrência ignorado",
)


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    assert TEST_DATABASE_URL is not None
    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        connection.execute(text(f"CREATE SCHEMA {SCHEMA}"))
    admin_engine.dispose()

    database_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True).execution_options(
        schema_translate_map={None: SCHEMA}
    )
    Base.metadata.create_all(database_engine)
    yield database_engine
    Base.metadata.drop_all(database_engine)
    database_engine.dispose()

    admin_engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    with admin_engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
    admin_engine.dispose()


@pytest.fixture
def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def _seed(session: Session) -> tuple[uuid.UUID, uuid.UUID]:
    seed_current_season(session, NOW)
    referrer = User(status="active")
    invitee = User(status="active")
    session.add_all([referrer, invitee])
    session.flush()
    code, _ = ensure_code(session, referrer.id, now=NOW)
    invite = create_invite(
        session,
        invitee_user_id=invitee.id,
        raw_code=code.code,
        now=NOW,
    )
    _, sport_format = make_format(session, sport_slug=f"sport-{uuid.uuid4().hex[:8]}", team_size=1)
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="casual",
        status="scheduled",
        court_preference="ANY",
        scheduled_start_at=START,
        scheduled_end_at=END,
        duration_minutes=60,
        center_lat=0,
        center_lng=0,
        radius_km=10,
        algorithm_version="v1",
    )
    session.add(lobby)
    session.flush()
    match = Match(
        lobby_id=lobby.id,
        state="FINALIZED",
        scheduled_start_at=START,
        scheduled_end_at=END,
        confirmation_deadline=START - timedelta(hours=1),
        check_in_opens_at=START - timedelta(hours=1),
        check_in_deadline=START - timedelta(minutes=30),
        substitution_deadline=START - timedelta(minutes=15),
        finalized_at=NOW,
    )
    session.add(match)
    session.flush()
    session.add(
        MatchParticipant(
            match_id=match.id,
            user_id=invitee.id,
            team=1,
            level="beginner",
            status="checked_in",
        )
    )
    invite_id = invite.id
    match_id = match.id
    session.commit()
    return invite_id, match_id


def test_concurrent_qualification_credits_once(
    session_factory: sessionmaker[Session],
) -> None:
    with session_factory() as session:
        invite_id, match_id = _seed(session)

    barrier = threading.Barrier(2)

    def qualify() -> int:
        with session_factory() as session:
            match = session.get(Match, match_id)
            assert match is not None
            barrier.wait(timeout=30)
            result = qualify_for_finalized_match(session, match, now=NOW)
            session.commit()
            return result

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: qualify(), range(2)))

    assert sum(results) == 1
    with session_factory() as session:
        invite = session.get(ReferralInvite, invite_id)
        assert invite is not None and invite.status == "QUALIFIED"
        assert invite.qualified_match_id == match_id
        keys = list(
            session.scalars(
                select(LobbyKey).where(LobbyKey.source == "referral").order_by(LobbyKey.source_ref)
            )
        )
        assert len(keys) == 2
        assert [key.source_ref for key in keys] == [
            f"referral:{invite_id}:invitee",
            f"referral:{invite_id}:referrer",
        ]
        names = list(
            session.scalars(
                select(AnalyticsEvent.event_name).where(
                    AnalyticsEvent.event_name.in_((REFERRAL_QUALIFIED, REFERRAL_CREDIT_GRANTED))
                )
            )
        )
        assert names.count(REFERRAL_QUALIFIED) == 1
        assert names.count(REFERRAL_CREDIT_GRANTED) == 2
