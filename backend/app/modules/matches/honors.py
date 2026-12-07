"""Honra pós-partida (ADR 0084)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.matches.models import Match, MatchHonor, MatchHonorSubmission, MatchParticipant
from app.modules.ratings.trust import TrustService
from app.modules.season.models import PlayerBadge, Season
from app.modules.season.service import (
    SeasonNotFound,
    active_season,
    award_badge,
    honored_badge,
)

HONOR_WINDOW = timedelta(hours=48)
HONOR_MAX_PER_VOTER = 2

# Critério de O Honrado (docs/product/ELOS_E_INSIGNIAS.md).
HONORED_MIN_MATCHES = 5
HONORED_MIN_PLAYERS = 8
HONORED_MIN_VALID_MATCHES = 10


class HonorError(Exception):
    """Erro de regra da honra pós-partida."""


class HonorWindowClosed(HonorError):
    """Partida não finalizada ou janela de 48 h encerrada."""


class HonorLimitExceeded(HonorError):
    """Mais de duas honras no mesmo envio."""


class HonorSelfInvalid(HonorError):
    """O votante não pode honrar a si mesmo."""


class HonorNotParticipant(HonorError):
    """Votante ou honrado não é participante presente da partida."""


class HonorAlreadySubmitted(HonorError):
    """O votante já enviou uma lista diferente."""


@dataclass(frozen=True)
class HonorState:
    match_id: uuid.UUID
    submitted: bool
    skipped: bool
    honoree_ids: tuple[uuid.UUID, ...]
    window_open: bool
    window_closes_at: datetime


@dataclass(frozen=True)
class HonoredProgress:
    """Progresso de O Honrado dentro de uma temporada."""

    matches: int
    players: int
    valid_matches: int

    @property
    def eligible(self) -> bool:
        return (
            self.matches >= HONORED_MIN_MATCHES
            and self.players >= HONORED_MIN_PLAYERS
            and self.valid_matches >= HONORED_MIN_VALID_MATCHES
        )


def honored_progress(session: Session, user_id: uuid.UUID, season: Season) -> HonoredProgress:
    """Agrega honras recebidas na temporada sem trazer linhas para o Python.

    Partida válida segue o domínio: ``FINALIZED`` com presença confirmada
    (``checked_in``) do jogador. A temporada da partida é a do ``finalized_at``,
    coerente com o gancho de XP e streak da ADR 0043.
    """

    valid_matches = (
        select(MatchParticipant.match_id)
        .join(Match, Match.id == MatchParticipant.match_id)
        .where(
            MatchParticipant.user_id == user_id,
            MatchParticipant.status == "checked_in",
            Match.state == "FINALIZED",
            Match.finalized_at >= season.starts_at,
            Match.finalized_at < season.ends_at,
        )
    )
    total = int(session.scalar(select(func.count()).select_from(valid_matches.subquery())) or 0)
    if total == 0:
        return HonoredProgress(matches=0, players=0, valid_matches=0)

    matches, players = session.execute(
        select(
            func.count(distinct(MatchHonor.match_id)),
            func.count(distinct(MatchHonor.voter_id)),
        ).where(
            MatchHonor.honoree_id == user_id,
            MatchHonor.match_id.in_(valid_matches),
        )
    ).one()
    return HonoredProgress(
        matches=int(matches),
        players=int(players),
        valid_matches=total,
    )


def award_honored_badge(
    session: Session,
    *,
    user_id: uuid.UUID,
    now: datetime | None = None,
) -> PlayerBadge | None:
    """Concede O Honrado se o critério estiver cumprido na temporada corrente.

    Sem temporada ativa o gancho é silencioso, como os demais ganchos de
    temporada. A concessão é idempotente por ``award_badge``.
    """

    moment = ensure_utc(now or utcnow())
    try:
        season = active_season(session, moment)
    except SeasonNotFound:
        return None
    if not honored_progress(session, user_id, season).eligible:
        return None
    return award_badge(session, user_id=user_id, badge=honored_badge(session, season))


class MatchHonorService:
    def __init__(self, session: Session) -> None:
        self._session = session

    def _match(self, match_id: uuid.UUID, *, lock: bool = False) -> Match:
        statement = select(Match).where(Match.id == match_id)
        if lock:
            statement = statement.with_for_update()
        match = self._session.scalars(statement).first()
        if match is None:
            raise HonorNotParticipant
        return match

    def _participant(self, match_id: uuid.UUID, user_id: uuid.UUID) -> MatchParticipant | None:
        return self._session.scalars(
            select(MatchParticipant).where(
                MatchParticipant.match_id == match_id,
                MatchParticipant.user_id == user_id,
            )
        ).first()

    def _window_closes_at(self, match: Match) -> datetime:
        return ensure_utc(match.scheduled_end_at) + HONOR_WINDOW

    def _window_open(self, match: Match, moment: datetime) -> bool:
        return match.state == "FINALIZED" and moment <= self._window_closes_at(match)

    def state(
        self,
        match_id: uuid.UUID,
        voter_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> HonorState:
        moment = ensure_utc(now or utcnow())
        match = self._match(match_id)
        voter = self._participant(match_id, voter_id)
        if voter is None or voter.status != "checked_in":
            raise HonorNotParticipant
        submission = self._session.scalars(
            select(MatchHonorSubmission).where(
                MatchHonorSubmission.match_id == match_id,
                MatchHonorSubmission.voter_id == voter_id,
            )
        ).first()
        honors = self._session.scalars(
            select(MatchHonor)
            .where(MatchHonor.match_id == match_id, MatchHonor.voter_id == voter_id)
            .order_by(MatchHonor.created_at, MatchHonor.id)
        ).all()
        return HonorState(
            match_id=match_id,
            submitted=submission is not None,
            skipped=bool(submission and submission.skipped),
            honoree_ids=tuple(item.honoree_id for item in honors),
            window_open=self._window_open(match, moment),
            window_closes_at=self._window_closes_at(match),
        )

    def submit(
        self,
        match_id: uuid.UUID,
        voter_id: uuid.UUID,
        user_ids: list[uuid.UUID],
        *,
        now: datetime | None = None,
    ) -> HonorState:
        moment = ensure_utc(now or utcnow())
        match = self._match(match_id, lock=True)
        if not self._window_open(match, moment):
            raise HonorWindowClosed
        if len(user_ids) > HONOR_MAX_PER_VOTER:
            raise HonorLimitExceeded
        voter = self._participant(match_id, voter_id)
        if voter is None or voter.status != "checked_in":
            raise HonorNotParticipant

        targets = list(dict.fromkeys(user_ids))
        if voter_id in targets:
            raise HonorSelfInvalid
        for target_id in targets:
            target = self._participant(match_id, target_id)
            if target is None or target.status != "checked_in":
                raise HonorNotParticipant

        existing = self._session.scalars(
            select(MatchHonorSubmission)
            .where(
                MatchHonorSubmission.match_id == match_id,
                MatchHonorSubmission.voter_id == voter_id,
            )
            .with_for_update()
        ).first()
        if existing is not None:
            current = set(
                self._session.scalars(
                    select(MatchHonor.honoree_id).where(
                        MatchHonor.match_id == match_id,
                        MatchHonor.voter_id == voter_id,
                    )
                ).all()
            )
            if current == set(targets):
                return self.state(match_id, voter_id, now=moment)
            raise HonorAlreadySubmitted

        if not targets:
            self._session.add(
                MatchHonorSubmission(
                    match_id=match_id,
                    voter_id=voter_id,
                    submitted_at=moment,
                    skipped=True,
                )
            )
            self._session.flush()
            return self.state(match_id, voter_id, now=moment)

        trust = TrustService(self._session)
        for target_id in targets:
            honor = MatchHonor(
                match_id=match_id,
                voter_id=voter_id,
                honoree_id=target_id,
                created_at=moment,
            )
            self._session.add(honor)
            self._session.flush()
            trust.apply_event(
                target_id,
                "honor_received",
                match_id=match_id,
                details={"honor_id": str(honor.id)},
                now=moment,
            )
        for target_id in targets:
            award_honored_badge(self._session, user_id=target_id, now=moment)
        self._session.add(
            MatchHonorSubmission(
                match_id=match_id,
                voter_id=voter_id,
                submitted_at=moment,
                skipped=False,
            )
        )
        self._session.flush()
        return self.state(match_id, voter_id, now=moment)


__all__ = [
    "HONORED_MIN_MATCHES",
    "HONORED_MIN_PLAYERS",
    "HONORED_MIN_VALID_MATCHES",
    "HONOR_MAX_PER_VOTER",
    "HONOR_WINDOW",
    "HonorAlreadySubmitted",
    "HonorError",
    "HonorLimitExceeded",
    "HonorNotParticipant",
    "HonorSelfInvalid",
    "HonorState",
    "HonorWindowClosed",
    "HonoredProgress",
    "MatchHonorService",
    "award_honored_badge",
    "honored_progress",
]
