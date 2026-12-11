"""Modelo e constraints de OP (ADR 0092, Q-48 fase A)."""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.season.models import Season
from tests.helpers_results import build_match, make_format, make_user


def _season_id(session: Session) -> uuid.UUID:
    season = session.scalar(select(Season))
    assert season is not None
    return season.id


def _state(
    session: Session,
    *,
    elo: str | None = "INICIADO",
    subdivision: int | None = 4,
    op: int = 0,
    lenda: bool = False,
) -> PlayerSeasonOp:
    user_id = make_user(session)
    _, sport_format = make_format(session)
    return PlayerSeasonOp(
        user_id=user_id,
        format_id=sport_format.id,
        season_id=_season_id(session),
        elo=elo,
        subdivision=subdivision,
        op=op,
        lenda=lenda,
    )


def _assert_constraint_violation(session: Session, row: PlayerSeasonOp) -> None:
    with pytest.raises(IntegrityError):
        with session.begin_nested():
            session.add(row)
            session.flush()


def test_state_round_trip(db_session: Session) -> None:
    state = _state(db_session, elo="COMPETIDOR", subdivision=3, op=40)
    db_session.add(state)
    db_session.commit()

    key = (state.user_id, state.format_id, state.season_id)
    db_session.expire_all()
    loaded = db_session.get(PlayerSeasonOp, key)

    assert loaded is not None
    assert loaded.elo == "COMPETIDOR"
    assert loaded.subdivision == 3
    assert loaded.op == 40
    assert loaded.lenda is False


def test_placement_state_allows_null_elo_and_subdivision(db_session: Session) -> None:
    state = _state(db_session, elo=None, subdivision=None, op=0)
    db_session.add(state)
    db_session.commit()

    db_session.expire_all()
    loaded = db_session.get(PlayerSeasonOp, (state.user_id, state.format_id, state.season_id))
    assert loaded is not None
    assert loaded.elo is None
    assert loaded.subdivision is None


def test_lenda_has_no_subdivision(db_session: Session) -> None:
    state = _state(db_session, elo="LENDA", subdivision=None, lenda=True)
    db_session.add(state)
    db_session.commit()

    db_session.expire_all()
    loaded = db_session.get(PlayerSeasonOp, (state.user_id, state.format_id, state.season_id))
    assert loaded is not None
    assert loaded.elo == "LENDA"
    assert loaded.subdivision is None
    assert loaded.lenda is True


def test_lenda_flag_must_match_elo(db_session: Session) -> None:
    _assert_constraint_violation(
        db_session, _state(db_session, elo="INICIADO", subdivision=4, lenda=True)
    )
    _assert_constraint_violation(
        db_session, _state(db_session, elo="LENDA", subdivision=None, lenda=False)
    )


@pytest.mark.parametrize("subdivision", [0, 5])
def test_subdivision_must_be_between_1_and_4(db_session: Session, subdivision: int) -> None:
    _assert_constraint_violation(
        db_session, _state(db_session, elo="INICIADO", subdivision=subdivision)
    )


def test_lenda_rejects_subdivision(db_session: Session) -> None:
    _assert_constraint_violation(db_session, _state(db_session, elo="LENDA", subdivision=1))


def test_non_lenda_requires_subdivision(db_session: Session) -> None:
    _assert_constraint_violation(db_session, _state(db_session, elo="COROADO", subdivision=None))


def test_unknown_elo_is_rejected(db_session: Session) -> None:
    _assert_constraint_violation(db_session, _state(db_session, elo="PRATA", subdivision=1))


def test_negative_op_is_rejected(db_session: Session) -> None:
    _assert_constraint_violation(db_session, _state(db_session, op=-1))


def test_event_round_trip_and_unique_user_match(db_session: Session) -> None:
    match, users, _, sport_format = build_match(db_session)
    season_id = _season_id(db_session)
    event = OpEvent(
        user_id=users[0],
        format_id=sport_format.id,
        season_id=season_id,
        match_id=match.id,
        delta=40,
        op_after=40,
        expected=Decimal("0.5000"),
        mmr_before=Decimal("1500.0000"),
        mmr_after=Decimal("1510.0000"),
    )
    db_session.add(event)
    db_session.commit()
    db_session.expire_all()

    loaded = db_session.get(OpEvent, event.id)
    assert loaded is not None
    assert loaded.delta == 40
    assert loaded.op_after == 40
    assert loaded.expected == Decimal("0.5000")
    assert loaded.mmr_before == Decimal("1500.0000")

    duplicate = OpEvent(
        user_id=users[0],
        format_id=sport_format.id,
        season_id=season_id,
        match_id=match.id,
        delta=40,
        op_after=80,
    )
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(duplicate)
            db_session.flush()


def test_events_without_match_are_not_unique(db_session: Session) -> None:
    user_id = make_user(db_session)
    _, sport_format = make_format(db_session)
    season_id = _season_id(db_session)
    for op_after in (0, 0):
        db_session.add(
            OpEvent(
                user_id=user_id,
                format_id=sport_format.id,
                season_id=season_id,
                match_id=None,
                delta=0,
                op_after=op_after,
            )
        )
    db_session.commit()

    events = db_session.scalars(
        select(OpEvent).where(OpEvent.user_id == user_id, OpEvent.match_id.is_(None))
    ).all()
    assert len(events) == 2


def test_event_types_coexist_for_the_same_match(db_session: Session) -> None:
    match, users, _, sport_format = build_match(db_session)
    season_id = _season_id(db_session)
    common = {
        "user_id": users[0],
        "format_id": sport_format.id,
        "season_id": season_id,
        "match_id": match.id,
        "delta": 0,
        "op_after": 0,
    }
    db_session.add(OpEvent(event_type="ranked_match", **common))
    db_session.add(OpEvent(event_type="legend_enter", **common))
    db_session.commit()

    events = db_session.scalars(
        select(OpEvent).where(OpEvent.match_id == match.id, OpEvent.user_id == users[0])
    ).all()
    assert {event.event_type for event in events} == {"ranked_match", "legend_enter"}

    duplicate = OpEvent(event_type="legend_enter", **common)
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(duplicate)
            db_session.flush()


def test_season_reset_is_unique_per_user_season_format(db_session: Session) -> None:
    user_id = make_user(db_session)
    _, sport_format = make_format(db_session)
    season_id = _season_id(db_session)
    common = {
        "user_id": user_id,
        "format_id": sport_format.id,
        "season_id": season_id,
        "match_id": None,
        "event_type": "season_reset",
        "delta": 0,
        "op_after": 0,
    }
    db_session.add(OpEvent(**common))
    db_session.flush()

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(OpEvent(**common))
            db_session.flush()
