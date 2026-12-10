"""Aplicação idempotente de OP (ADR 0092 §2.3, §2.4, §2.9 e §2.10).

Cada partida ranqueada finalizada com presença gera no máximo um evento de OP
por jogador. A colocação usa ``player_season_op.placement_matches`` como fonte
por temporada/modalidade; ao completar cinco partidas o estado nasce em
Iniciado IV com 0 OP. Depois da colocação, a fórmula de ``progression`` calcula
o delta a partir do resultado e da probabilidade de vitória registrados no
``rating_events`` da mesma transação.

Esta fase não integra a chamada à finalização de partida (Q-67 fase D), não
implementa promoção/queda com carry, Lenda, reset nem no-show.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matches.service import MatchNotFound
from app.modules.matchmaking.models import Lobby
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.progression import (
    INICIAL_ELO,
    INICIAL_SUBDIVISION,
    PLACEMENT_MATCHES,
    delta_for,
)
from app.modules.ratings.models import RatingEvent
from app.modules.season.models import Season
from app.modules.season.service import SeasonNotFound, active_season

EVENT_PLACEMENT = "placement"
EVENT_RANKED = "ranked_match"


class OpNotApplicable(Exception):
    """Partida ou situação que não gera OP."""


@dataclass(frozen=True)
class OpApplicationResult:
    match_id: uuid.UUID
    applied: int
    already_applied: bool = False


@dataclass(frozen=True)
class OpSnapshot:
    """Leitura do estado visível; nunca inclui MMR, RD ou volatilidade."""

    season_id: uuid.UUID | None
    elo: str | None
    subdivision: int | None
    op: int
    placement_matches: int
    placed_at: datetime | None
    in_legend: bool

    @property
    def in_placement(self) -> bool:
        return self.placed_at is None

    @property
    def placement_matches_remaining(self) -> int:
        return max(0, PLACEMENT_MATCHES - self.placement_matches)


class OpService:
    """Aplica OP uma única vez por partida/usuário."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def read(
        self,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> OpSnapshot:
        """Estado da temporada ativa; nunca cria linha em rota de leitura."""
        season = self._season(ensure_utc(now or utcnow()))
        state = (
            self._session.get(PlayerSeasonOp, (user_id, format_id, season.id))
            if season is not None
            else None
        )
        if state is None:
            return OpSnapshot(
                season_id=season.id if season is not None else None,
                elo=None,
                subdivision=None,
                op=0,
                placement_matches=0,
                placed_at=None,
                in_legend=False,
            )
        return OpSnapshot(
            season_id=state.season_id,
            elo=state.elo,
            subdivision=state.subdivision,
            op=state.op,
            placement_matches=state.placement_matches,
            placed_at=state.placed_at,
            in_legend=state.lenda,
        )

    def apply_match(
        self,
        match_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> OpApplicationResult:
        """Aplica OP da partida; reexecução não duplica eventos.

        Exige MMR já aplicado na mesma transação: a probabilidade de vitória e o
        MMR antes/depois vêm do ``rating_event`` do jogador.
        """
        moment = ensure_utc(now or utcnow())
        match = self._session.get(
            Match,
            match_id,
            with_for_update=True,
            populate_existing=True,
        )
        if match is None:
            raise MatchNotFound("partida não encontrada")
        if match.state != "FINALIZED" or match.final_result not in (
            "TEAM_1",
            "TEAM_2",
            "DRAW",
        ):
            raise OpNotApplicable("partida não está finalizada")
        if match.lobby_id is None:
            raise OpNotApplicable("partida sem lobby de matchmaking")

        lobby = self._session.get(Lobby, match.lobby_id)
        if lobby is None or lobby.mode != "ranked":
            raise OpNotApplicable("partida não é ranqueada")

        season = self._season(moment)
        if season is None:
            raise OpNotApplicable("sem temporada ativa")

        participants = list(
            self._session.scalars(
                select(MatchParticipant)
                .where(
                    MatchParticipant.match_id == match.id,
                    MatchParticipant.status == "checked_in",
                )
                .order_by(MatchParticipant.team, MatchParticipant.id)
            )
        )
        if not participants:
            raise OpNotApplicable("partida sem presença")

        ratings = {
            event.user_id: event
            for event in self._session.scalars(
                select(RatingEvent).where(RatingEvent.match_id == match.id)
            )
        }
        eligible = [participant for participant in participants if participant.user_id in ratings]
        if not eligible:
            raise OpNotApplicable("partida sem MMR aplicado")

        applied = 0
        already = 0
        for participant in eligible:
            existing = self._session.scalar(
                select(OpEvent.id).where(
                    OpEvent.user_id == participant.user_id,
                    OpEvent.match_id == match.id,
                )
            )
            if existing is not None:
                already += 1
                continue
            self._apply_participant(
                user_id=participant.user_id,
                format_id=lobby.format_id,
                season=season,
                match=match,
                rating_event=ratings[participant.user_id],
                moment=moment,
            )
            applied += 1

        self._session.flush()
        return OpApplicationResult(
            match_id=match.id,
            applied=applied,
            already_applied=applied == 0 and already > 0,
        )

    def _apply_participant(
        self,
        *,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        season: Season,
        match: Match,
        rating_event: RatingEvent,
        moment: datetime,
    ) -> OpEvent:
        state = self._state_for(user_id, format_id, season.id, moment)
        event_type = EVENT_RANKED
        delta = 0

        if state.placed_at is None:
            # Colocação: derrota/vitória/empate valem 0 OP; a 5ª partida grava
            # o estado inicial (Iniciado IV com 0 OP) e encerra a colocação.
            event_type = EVENT_PLACEMENT
            state.placement_matches = min(PLACEMENT_MATCHES, state.placement_matches + 1)
            if state.placement_matches >= PLACEMENT_MATCHES:
                state.elo = INICIAL_ELO
                state.subdivision = INICIAL_SUBDIVISION
                state.op = 0
                state.placed_at = moment
            op_after = state.op
        else:
            outcome = delta_for(
                expected=rating_event.expected_score,
                result=rating_event.result,
                mmr=rating_event.rating_before,
                elo=state.elo,
                subdivision=state.subdivision,
            )
            op_before = state.op
            # Sem promoção/queda nesta fase (Q-67 fase C), o piso de 0 é a única
            # barreira; o excedente de 100 permanece no degrau até a fase C.
            op_after = max(0, op_before + outcome.delta)
            delta = op_after - op_before
            state.op = op_after

        state.updated_at = moment
        event = OpEvent(
            user_id=user_id,
            format_id=format_id,
            season_id=season.id,
            match_id=match.id,
            event_type=event_type,
            delta=delta,
            op_after=op_after,
            expected=Decimal(str(rating_event.expected_score)),
            mmr_before=Decimal(str(rating_event.rating_before)),
            mmr_after=Decimal(str(rating_event.rating_after)),
            created_at=moment,
        )
        self._session.add(event)
        return event

    def _state_for(
        self,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        season_id: uuid.UUID,
        moment: datetime,
    ) -> PlayerSeasonOp:
        key = (user_id, format_id, season_id)
        state = self._session.get(PlayerSeasonOp, key, with_for_update=True)
        if state is not None:
            return state

        state = PlayerSeasonOp(
            user_id=user_id,
            format_id=format_id,
            season_id=season_id,
            elo=None,
            subdivision=None,
            op=0,
            lenda=False,
            placement_matches=0,
            placed_at=None,
            updated_at=moment,
        )
        try:
            with self._session.begin_nested():
                self._session.add(state)
                self._session.flush()
        except IntegrityError:
            state = self._session.get(PlayerSeasonOp, key, with_for_update=True)
            if state is None:
                raise
        return state

    def _season(self, moment: datetime) -> Season | None:
        try:
            return active_season(self._session, moment)
        except SeasonNotFound:
            return None


__all__ = [
    "EVENT_PLACEMENT",
    "EVENT_RANKED",
    "OpApplicationResult",
    "OpNotApplicable",
    "OpService",
    "OpSnapshot",
]
