"""Regras de temporada (``season_rules``): trilha curta, teto e claims (Q-47).

A temporada 2026-Q4 continua com 30 níveis, 150 XP por nível e teto de 1.000.
A partir de 2027-Q1 a temporada tem 8 níveis de 300 XP (2.400 no total) e teto
de 500 XP por dia. Nenhum número fica hardcoded no fluxo: tudo vem da regra.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.progress import build_progress
from app.modules.finance.models import FinanceEvent
from app.modules.lobby_keys.models import LobbyKey
from app.modules.season.models import (
    PlayerBadge,
    PlayerItem,
    Season,
    SeasonTrackLevel,
)
from app.modules.season.service import (
    DAILY_XP_CAP,
    ClaimError,
    award_xp,
    claim_level,
    level_for,
    progress_for,
    rules_for,
    seed_current_season,
    seed_season_track,
    tier_for,
    xp_day,
)
from app.modules.tickets.service import get_balance
from tests.helpers_results import make_user
from tests.migration_head import BACKEND_ROOT

NOW_2026 = datetime(2026, 12, 10, 15, 0, tzinfo=UTC)
NOW_2027 = datetime(2027, 2, 10, 15, 0, tzinfo=UTC)

SHORT_ITEM_ORDER = [
    None,
    "q4_emote_joinha",
    "q4_headband",
    "q4_entry_bolt",
    "q4_emote_clap",
    "q4_lobby_smoke",
    "q4_glasses",
    "q4_badge_season",
]
SHORT_TICKETS = [1, 0, 0, 0, 1, 0, 2, 0]
SHORT_KEYS = [0, 0, 1, 0, 0, 1, 0, 1]


def new_season(db_session: Session) -> Season:
    return seed_current_season(db_session, now=NOW_2027)


def short_track(db_session: Session, season: Season) -> list[SeasonTrackLevel]:
    return list(
        db_session.scalars(
            select(SeasonTrackLevel)
            .where(SeasonTrackLevel.season_id == season.id)
            .order_by(SeasonTrackLevel.level)
        ).all()
    )


def test_new_season_gets_short_rules_and_track(db_session: Session) -> None:
    season = new_season(db_session)
    rules = rules_for(db_session, season)
    assert rules is not None
    assert (
        rules.daily_xp_cap,
        rules.total_xp,
        rules.levels_count,
    ) == (500, 2400, 8)

    seed_season_track(db_session, season)
    levels = short_track(db_session, season)
    assert [row.level for row in levels] == list(range(1, 9))
    assert [row.xp_required for row in levels] == [300 * level for level in range(1, 9)]
    assert [row.item_code for row in levels] == SHORT_ITEM_ORDER
    assert [row.free_tickets for row in levels] == SHORT_TICKETS
    assert sum(row.free_tickets for row in levels) == 4
    assert [row.lobby_keys for row in levels] == SHORT_KEYS
    assert sum(row.lobby_keys for row in levels) == 3
    assert {row.level for row in levels if row.track == "pass"} == {4, 6, 7}

    # Idempotente: semear de novo não duplica degraus.
    seed_season_track(db_session, season)
    assert len(short_track(db_session, season)) == 8


def test_2026_q4_keeps_thirty_levels_and_untouched(db_session: Session) -> None:
    season = seed_current_season(db_session, now=NOW_2026)
    assert season.code == "2026-Q4"
    assert rules_for(db_session, season) is None

    seed_season_track(db_session, season)
    levels = short_track(db_session, season)
    assert len(levels) == 30
    assert levels[0].xp_required == 150
    assert levels[-1].xp_required == 150 * 30
    assert sum(row.free_tickets for row in levels) == 6
    assert level_for(150 * 30) == 30
    assert DAILY_XP_CAP == 1_000

    # Criar a temporada nova não altera a trilha nem cria regra na anterior.
    new_season(db_session)
    assert rules_for(db_session, season) is None
    assert len(short_track(db_session, season)) == 30


def test_short_track_drives_level_and_next_level_xp(db_session: Session) -> None:
    season = new_season(db_session)
    seed_season_track(db_session, season)
    user_id = make_user(db_session)
    award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=600,
        source="admin",
        idempotency_key="admin:600",
        now=NOW_2027,
    )
    db_session.commit()

    view = build_progress(db_session, user_id, NOW_2027)
    assert view is not None
    assert (view.xp_total, view.level, view.next_level_xp) == (600, 2, 900)

    award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=1_800,
        source="admin",
        idempotency_key="admin:1800",
        now=NOW_2027,
    )
    db_session.commit()
    view = build_progress(db_session, user_id, NOW_2027)
    assert view is not None
    assert (view.level, view.next_level_xp, view.tier) == (8, None, "ouro")


def test_tier_cutoffs_follow_track_format(db_session: Session) -> None:
    short = new_season(db_session)
    short_rules = rules_for(db_session, short)
    assert short_rules is not None
    assert [tier_for(level, rules=short_rules) for level in (2, 3, 5, 6, 8)] == [
        "bronze",
        "prata",
        "prata",
        "ouro",
        "ouro",
    ]

    legacy = seed_current_season(db_session, now=NOW_2026)
    legacy_rules = rules_for(db_session, legacy)
    assert legacy_rules is None
    assert [tier_for(level, rules=legacy_rules) for level in (9, 10, 20)] == [
        "bronze",
        "prata",
        "ouro",
    ]


def test_daily_cap_is_500_on_new_season(db_session: Session) -> None:
    season = new_season(db_session)
    user_id = make_user(db_session)

    record = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=600,
        source="match",
        idempotency_key="match:600",
        now=NOW_2027,
    )
    assert record.xp_total == 500
    assert record.level == 1

    events = list(
        db_session.scalars(select(FinanceEvent).where(FinanceEvent.event_type == "xp.capped")).all()
    )
    assert len(events) == 1
    metadata = events[0].event_metadata
    assert metadata["cap"] == 500
    assert metadata["xp_gross"] == 600
    assert metadata["xp_credited"] == 500
    assert metadata["day"] == xp_day(NOW_2027).isoformat()

    # Segundo crédito no mesmo dia não passa do teto nem duplica o evento.
    again = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=100,
        source="match",
        idempotency_key="match:100",
        now=NOW_2027,
    )
    assert again.xp_total == 500
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(FinanceEvent)
            .where(FinanceEvent.event_type == "xp.capped")
        )
        == 1
    )


def test_daily_cap_stays_1000_on_2026_q4(db_session: Session) -> None:
    season = seed_current_season(db_session, now=NOW_2026)
    user_id = make_user(db_session)

    record = award_xp(
        db_session,
        user_id=user_id,
        season=season,
        amount=1_200,
        source="match",
        idempotency_key="match:1200",
        now=NOW_2026,
    )
    assert record.xp_total == 1_000
    event = db_session.scalar(select(FinanceEvent).where(FinanceEvent.event_type == "xp.capped"))
    assert event is not None and event.event_metadata["cap"] == 1_000


def test_claim_short_track_rewards_and_pass_rules(db_session: Session) -> None:
    season = new_season(db_session)
    seed_season_track(db_session, season)
    user_id = make_user(db_session)
    progress_for(db_session, user_id, season).xp_total = 2_400
    db_session.commit()

    with pytest.raises(ClaimError, match="pass_required"):
        claim_level(db_session, user_id=user_id, season=season, level=4)

    _claim, item_code, tickets = claim_level(db_session, user_id=user_id, season=season, level=1)
    assert (item_code, tickets) == (None, 1)
    assert get_balance(db_session, user_id) == 1

    claim_level(db_session, user_id=user_id, season=season, level=3, has_pass=True)
    assert (
        db_session.scalar(
            select(func.count()).select_from(LobbyKey).where(LobbyKey.user_id == user_id)
        )
        == 1
    )

    _claim, item_code, _tickets = claim_level(
        db_session, user_id=user_id, season=season, level=4, has_pass=True
    )
    assert item_code == "q4_entry_bolt"
    assert (
        db_session.scalar(
            select(PlayerItem).where(
                PlayerItem.user_id == user_id,
                PlayerItem.item_code == "q4_entry_bolt",
            )
        )
        is not None
    )

    claim_level(db_session, user_id=user_id, season=season, level=8, has_pass=True)
    badge = db_session.scalar(select(PlayerBadge).where(PlayerBadge.user_id == user_id))
    assert badge is not None
    assert (
        db_session.scalar(
            select(func.count()).select_from(LobbyKey).where(LobbyKey.user_id == user_id)
        )
        == 2
    )

    # Reivindicar de novo não duplica ingresso nem chave.
    claim_level(db_session, user_id=user_id, season=season, level=1)
    assert get_balance(db_session, user_id) == 1
    assert (
        db_session.scalar(
            select(func.count()).select_from(LobbyKey).where(LobbyKey.user_id == user_id)
        )
        == 2
    )


def test_season_rules_migration_is_reviewable_and_single_head() -> None:
    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    script = ScriptDirectory.from_config(config)
    heads = script.get_heads()
    assert len(heads) == 1
    revision = script.get_revision(heads[0])
    assert revision is not None and revision.down_revision is not None

    versions = Path(revision.path).parent
    sources = "\n".join(path.read_text(encoding="utf-8") for path in versions.glob("*.py"))
    assert '"season_rules"' in sources
