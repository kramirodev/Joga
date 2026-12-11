"""Aplicação idempotente de OP (ADR 0092 §2.3–§2.10).

Cada partida ranqueada finalizada com presença gera no máximo um evento de OP
por jogador. A colocação usa ``player_season_op.placement_matches`` como fonte
por temporada/modalidade; ao completar cinco partidas o elo e a subdivisão são
derivados do MMR após a última partida (teto Coroado III) com OP 0. Depois da
colocação, a fórmula de ``progression`` calcula o delta e ``apply_carry`` aplica
promoção/queda com o excedente.

A fase C também mantém a Lenda (50 vagas por temporada/modalidade) e o reset
trimestral. A fase D liga o hook da finalização de partida e do fechamento da
temporada e expõe o ranking por OP. A Q-70 acrescenta o no-show: participante
``no_show`` de partida ranqueada finalizada recebe uma derrota de OP uma única
vez, sem OP positivo e sem duplicar as penalidades existentes de trust/honra.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matches.service import MatchNotFound
from app.modules.matchmaking.models import Lobby
from app.modules.op.models import OpEvent, PlayerSeasonOp
from app.modules.op.progression import (
    ELO_ORDER,
    LENDA_ELO,
    LENDA_MIN_OP,
    PLACEMENT_MATCHES,
    SUBDIVISIONS_PER_ELO,
    LegendCandidate,
    apply_carry,
    delta_for,
    mmr_after_reset,
    ordinal_for_elo,
    placement_position,
    select_legend_members,
)
from app.modules.profile.models import UserProfile
from app.modules.ratings.engine import DEFAULT_RATING, division_for, expected_score
from app.modules.ratings.models import RatingAccount, RatingEvent, SeasonPlacement
from app.modules.season.models import Season
from app.modules.season.service import SeasonNotFound, active_season

EVENT_PLACEMENT = "placement"
EVENT_RANKED = "ranked_match"
EVENT_NO_SHOW = "no_show"
EVENT_LEGEND_ENTER = "legend_enter"
EVENT_LEGEND_EXIT = "legend_exit"
EVENT_SEASON_RESET = "season_reset"

# Eventos de resultado de uma partida; a idempotência cobre os três porque um
# participante só pode estar em um dos estados (presente ou ausente).
RESULT_EVENT_TYPES = (EVENT_PLACEMENT, EVENT_RANKED, EVENT_NO_SHOW)

COROADO_ELO = "COROADO"
COROADO_I_SUBDIVISION = 1


class OpNotApplicable(Exception):
    """Partida ou situação que não gera OP."""


def _ordinal_expression() -> ColumnElement[int]:
    """Ordinal do degrau em SQL (0 = Iniciado IV … 16 = Lenda).

    ``elo`` nulo (colocação) resulta em ``NULL``; o chamador decide o valor de
    ordenação (aqui, sempre depois de qualquer degrau real).
    """
    base = case(
        (PlayerSeasonOp.elo == ELO_ORDER[0], 0),
        (PlayerSeasonOp.elo == ELO_ORDER[1], 1),
        (PlayerSeasonOp.elo == ELO_ORDER[2], 2),
        (PlayerSeasonOp.elo == ELO_ORDER[3], 3),
        (PlayerSeasonOp.elo == LENDA_ELO, 4),
        else_=None,
    )
    subdivision = func.coalesce(4 - PlayerSeasonOp.subdivision, 0)
    return base * SUBDIVISIONS_PER_ELO + subdivision


@dataclass(frozen=True)
class OpApplicationResult:
    match_id: uuid.UUID
    applied: int
    already_applied: bool = False


@dataclass(frozen=True)
class SeasonResetResult:
    """Resultado do reset trimestral; reexecução não repete MMR nem eventos."""

    previous_season_id: uuid.UUID
    season_id: uuid.UUID
    players: int
    resets: int
    states_created: int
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


@dataclass(frozen=True)
class OpLeaderboardRow:
    """Linha do ranking por OP; nunca carrega MMR, RD ou volatilidade."""

    user_id: uuid.UUID
    display_name: str | None
    division: str
    matches_played: int
    op: int
    elo: str | None
    subdivision: int | None
    in_legend: bool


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

    def leaderboard(
        self,
        format_id: uuid.UUID,
        *,
        limit: int,
        offset: int,
        now: datetime | None = None,
    ) -> tuple[list[OpLeaderboardRow], int]:
        """Ranking da temporada ativa ordenado pelo degrau e pelo OP (§2.11).

        Só entra quem completou a colocação da temporada. Quem ainda não tem
        linha de OP (dados anteriores à fase D) permanece listado no fim, com
        ``op=0`` e a divisão legada derivada do MMR; nada de MMR vai à resposta.
        Sem temporada ativa não existe OP: o chamador usa a leitura legada.
        """
        if limit <= 0 or offset < 0:
            raise ValueError("paginação inválida")
        season = self._season(ensure_utc(now or utcnow()))
        if season is None:
            return [], 0

        def joined(statement: Any) -> Any:
            return statement.join(
                SeasonPlacement,
                SeasonPlacement.user_id == RatingAccount.user_id,
            ).outerjoin(
                PlayerSeasonOp,
                and_(
                    PlayerSeasonOp.user_id == RatingAccount.user_id,
                    PlayerSeasonOp.format_id == format_id,
                    PlayerSeasonOp.season_id == season.id,
                ),
            )

        filters = (
            RatingAccount.format_id == format_id,
            SeasonPlacement.season_id == season.id,
            SeasonPlacement.matches_played >= PLACEMENT_MATCHES,
        )
        ordinal = func.coalesce(_ordinal_expression(), -1)
        op_column = func.coalesce(PlayerSeasonOp.op, 0)
        rows_statement = joined(
            select(
                RatingAccount,
                UserProfile.display_name,
                SeasonPlacement.matches_played,
                PlayerSeasonOp,
            ).outerjoin(UserProfile, UserProfile.user_id == RatingAccount.user_id)
        ).where(*filters)
        rows_statement = (
            rows_statement.order_by(
                ordinal.desc(),
                op_column.desc(),
                RatingAccount.user_id,
            )
            .limit(limit)
            .offset(offset)
        )
        total = int(
            self._session.scalar(
                joined(select(func.count()).select_from(RatingAccount)).where(*filters)
            )
            or 0
        )

        entries: list[OpLeaderboardRow] = []
        for account, display_name, matches, state in self._session.execute(rows_statement):
            elo = state.elo if state is not None else None
            entries.append(
                OpLeaderboardRow(
                    user_id=account.user_id,
                    display_name=display_name,
                    division=elo if elo is not None else division_for(account.rating, matches),
                    matches_played=matches,
                    op=state.op if state is not None else 0,
                    elo=elo,
                    subdivision=state.subdivision if state is not None else None,
                    in_legend=bool(state.lenda) if state is not None else False,
                )
            )
        return entries, total

    def position_for(
        self,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> int | None:
        """Posição no ranking por OP; ``None`` enquanto a colocação não termina."""
        season = self._season(ensure_utc(now or utcnow()))
        if season is None:
            return None
        state = self._session.get(PlayerSeasonOp, (user_id, format_id, season.id))
        placement = self._session.get(SeasonPlacement, (user_id, season.id))
        if (
            state is None
            or state.placed_at is None
            or state.elo is None
            or placement is None
            or placement.matches_played < PLACEMENT_MATCHES
        ):
            return None
        my_ordinal = ordinal_for_elo(state.elo, state.subdivision)
        ordinal = func.coalesce(_ordinal_expression(), -1)
        op_column = func.coalesce(PlayerSeasonOp.op, 0)
        higher = self._session.scalar(
            select(func.count())
            .select_from(RatingAccount)
            .join(SeasonPlacement, SeasonPlacement.user_id == RatingAccount.user_id)
            .outerjoin(
                PlayerSeasonOp,
                and_(
                    PlayerSeasonOp.user_id == RatingAccount.user_id,
                    PlayerSeasonOp.format_id == format_id,
                    PlayerSeasonOp.season_id == season.id,
                ),
            )
            .where(
                RatingAccount.format_id == format_id,
                SeasonPlacement.season_id == season.id,
                SeasonPlacement.matches_played >= PLACEMENT_MATCHES,
                or_(
                    ordinal > my_ordinal,
                    and_(ordinal == my_ordinal, op_column > state.op),
                    and_(
                        ordinal == my_ordinal,
                        op_column == state.op,
                        RatingAccount.user_id < user_id,
                    ),
                ),
            )
        )
        return int(higher or 0) + 1

    def apply_match(
        self,
        match_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> OpApplicationResult:
        """Aplica OP da partida; reexecução não duplica eventos.

        Exige MMR já aplicado na mesma transação: a probabilidade de vitória e o
        MMR antes/depois vêm do ``rating_event`` do jogador. A temporada é
        travada antes do cálculo para serializar a reordenação da Lenda.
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
        season = self._lock_season(season.id)

        participants = list(
            self._session.scalars(
                select(MatchParticipant)
                .where(
                    MatchParticipant.match_id == match.id,
                    MatchParticipant.status.in_(("checked_in", "no_show")),
                )
                .order_by(MatchParticipant.team, MatchParticipant.id)
            )
        )
        present = [
            participant for participant in participants if participant.status == "checked_in"
        ]
        absent = [participant for participant in participants if participant.status == "no_show"]
        if not present:
            raise OpNotApplicable("partida sem presença")

        ratings = {
            event.user_id: event
            for event in self._session.scalars(
                select(RatingEvent).where(RatingEvent.match_id == match.id)
            )
        }
        eligible = [participant for participant in present if participant.user_id in ratings]
        if not eligible:
            raise OpNotApplicable("partida sem MMR aplicado")

        # Pré-validação sem escrita: um estado colocado sem elo é corrupção e
        # precisa abortar antes de qualquer evento, para que a finalização que
        # ignora ``OpNotApplicable`` não persista OP parcial. O no-show entra na
        # trava mesmo sem MMR aplicado.
        for participant in [*eligible, *absent]:
            state = self._session.get(
                PlayerSeasonOp,
                (participant.user_id, lobby.format_id, season.id),
                with_for_update=True,
                populate_existing=True,
            )
            if state is not None and state.placed_at is not None and state.elo is None:
                raise OpNotApplicable("estado colocado sem elo")

        applied = 0
        already = 0
        for participant in eligible:
            existing = self._session.scalar(
                select(OpEvent.id).where(
                    OpEvent.user_id == participant.user_id,
                    OpEvent.match_id == match.id,
                    OpEvent.event_type.in_(RESULT_EVENT_TYPES),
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

        for participant in absent:
            existing = self._session.scalar(
                select(OpEvent.id).where(
                    OpEvent.user_id == participant.user_id,
                    OpEvent.match_id == match.id,
                    OpEvent.event_type.in_(RESULT_EVENT_TYPES),
                )
            )
            if existing is not None:
                already += 1
                continue
            expected, mmr = self._no_show_baseline(
                participant=participant,
                present=present,
                ratings=ratings,
                format_id=lobby.format_id,
            )
            self._apply_no_show(
                user_id=participant.user_id,
                format_id=lobby.format_id,
                season=season,
                match=match,
                expected=expected,
                mmr=mmr,
                moment=moment,
            )
            applied += 1

        if applied:
            self._rebalance_legend(
                format_id=lobby.format_id,
                season=season,
                match_id=match.id,
                moment=moment,
            )

        self._session.flush()
        return OpApplicationResult(
            match_id=match.id,
            applied=applied,
            already_applied=applied == 0 and already > 0,
        )

    def reset_season(
        self,
        *,
        previous_season_id: uuid.UUID,
        season_id: uuid.UUID,
        now: datetime | None = None,
    ) -> SeasonResetResult:
        """Transição trimestral: MMR −25% e OP zerado na temporada seguinte.

        Não apaga a temporada anterior nem o ledger. Para cada jogador/modalidade
        com conta de rating ou estado de OP na temporada encerrada, regride o MMR
        em direção a 1500 (RD e volatilidade preservados), cria o estado de OP
        zero da nova temporada (colocação) e grava ``season_reset`` com o MMR
        antes/depois. A reexecução é idempotente pelo índice único parcial de
        ``season_reset`` e não aplica os 25% duas vezes. As vagas de Lenda da
        temporada anterior ficam intactas como histórico; a nova temporada
        começa sem Lenda.
        """

        if previous_season_id == season_id:
            raise OpNotApplicable("temporada anterior e seguinte são iguais")
        moment = ensure_utc(now or utcnow())
        seasons = {
            season.id: season
            for season in self._session.scalars(
                select(Season)
                .where(Season.id.in_((previous_season_id, season_id)))
                .order_by(Season.id)
                .with_for_update()
            )
        }
        previous = seasons.get(previous_season_id)
        following = seasons.get(season_id)
        if previous is None or following is None:
            raise OpNotApplicable("temporada não encontrada")

        pairs = self._reset_pairs(previous.id)
        resets = 0
        created = 0
        for user_id, format_id in sorted(pairs, key=lambda item: (str(item[0]), str(item[1]))):
            already = self._session.scalar(
                select(OpEvent.id).where(
                    OpEvent.user_id == user_id,
                    OpEvent.season_id == following.id,
                    OpEvent.format_id == format_id,
                    OpEvent.event_type == EVENT_SEASON_RESET,
                )
            )
            if already is not None:
                continue

            account = self._session.scalar(
                select(RatingAccount)
                .where(
                    RatingAccount.user_id == user_id,
                    RatingAccount.format_id == format_id,
                )
                .with_for_update()
            )
            rating_before: float | None = None
            rating_after: float | None = None
            if account is not None:
                rating_before = account.rating
                rating_after = mmr_after_reset(account.rating)
                account.rating = rating_after
                account.updated_at = moment

            state = self._session.get(
                PlayerSeasonOp,
                (user_id, format_id, following.id),
                with_for_update=True,
            )
            if state is None:
                state = PlayerSeasonOp(
                    user_id=user_id,
                    format_id=format_id,
                    season_id=following.id,
                    elo=None,
                    subdivision=None,
                    op=0,
                    lenda=False,
                    placement_matches=0,
                    placed_at=None,
                    updated_at=moment,
                )
                self._session.add(state)
                created += 1

            self._session.add(
                OpEvent(
                    user_id=user_id,
                    format_id=format_id,
                    season_id=following.id,
                    match_id=None,
                    event_type=EVENT_SEASON_RESET,
                    delta=0,
                    op_before=state.op,
                    op_after=state.op,
                    elo_before=state.elo,
                    elo_after=state.elo,
                    subdivision_before=state.subdivision,
                    subdivision_after=state.subdivision,
                    in_legend_after=state.lenda,
                    mmr_before=(Decimal(str(rating_before)) if rating_before is not None else None),
                    mmr_after=(Decimal(str(rating_after)) if rating_after is not None else None),
                    created_at=moment,
                )
            )
            resets += 1

        self._session.flush()
        return SeasonResetResult(
            previous_season_id=previous.id,
            season_id=following.id,
            players=len(pairs),
            resets=resets,
            states_created=created,
            already_applied=resets == 0,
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
        convergence: int | None = None
        op_before = state.op
        elo_before = state.elo
        subdivision_before = state.subdivision

        if state.placed_at is None:
            # Colocação: derrota/vitória/empate valem 0 OP. A 5ª partida grava
            # elo/subdivisão derivados do MMR após a partida (teto Coroado III)
            # com 0 OP e encerra a colocação.
            event_type = EVENT_PLACEMENT
            state.placement_matches = min(PLACEMENT_MATCHES, state.placement_matches + 1)
            if state.placement_matches >= PLACEMENT_MATCHES:
                state.elo, state.subdivision = placement_position(rating_event.rating_after)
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
            if state.elo is None:
                raise OpNotApplicable("estado colocado sem elo")
            position = apply_carry(
                elo=state.elo,
                subdivision=state.subdivision,
                op=state.op,
                delta=outcome.delta,
            )
            delta = outcome.delta
            convergence = outcome.convergence
            state.elo = position.elo
            state.subdivision = position.subdivision
            state.op = position.op
            op_after = position.op
            if (
                position.elo == COROADO_ELO
                and position.subdivision == COROADO_I_SUBDIVISION
                and (elo_before, subdivision_before) != (COROADO_ELO, COROADO_I_SUBDIVISION)
            ):
                state.entered_coroado_i_at = moment

        state.updated_at = moment
        event = OpEvent(
            user_id=user_id,
            format_id=format_id,
            season_id=season.id,
            match_id=match.id,
            event_type=event_type,
            delta=delta,
            op_before=op_before,
            op_after=op_after,
            elo_before=elo_before,
            elo_after=state.elo,
            subdivision_before=subdivision_before,
            subdivision_after=state.subdivision,
            convergence=convergence,
            in_legend_after=state.lenda,
            expected=Decimal(str(rating_event.expected_score)),
            mmr_before=Decimal(str(rating_event.rating_before)),
            mmr_after=Decimal(str(rating_event.rating_after)),
            created_at=moment,
        )
        self._session.add(event)
        return event

    def _no_show_baseline(
        self,
        *,
        participant: MatchParticipant,
        present: list[MatchParticipant],
        ratings: dict[uuid.UUID, RatingEvent],
        format_id: uuid.UUID,
    ) -> tuple[float, float]:
        """Probabilidade de vitória e MMR do ausente, sem evento de MMR.

        O no-show não entra no Glicko-2, então não existe ``rating_event`` com a
        probabilidade usada na partida. O MMR do jogador segue intacto e é lido
        da conta; a probabilidade é calculada contra a média dos adversários
        presentes com o mesmo ``expected_score`` do Glicko-2. Sem conta ou sem
        adversário avaliado, usa-se ``p=0.5`` (derrota base de 40 OP).
        """

        account = self._session.scalar(
            select(RatingAccount).where(
                RatingAccount.user_id == participant.user_id,
                RatingAccount.format_id == format_id,
            )
        )
        mmr = account.rating if account is not None else DEFAULT_RATING
        opponents = [
            ratings[player.user_id]
            for player in present
            if player.team != participant.team and player.user_id in ratings
        ]
        if not opponents:
            return 0.5, mmr
        opponent_rating = sum(event.rating_before for event in opponents) / len(opponents)
        opponent_deviation = sum(event.rating_deviation_before for event in opponents) / len(
            opponents
        )
        return expected_score(mmr, opponent_rating, opponent_deviation), mmr

    def _apply_no_show(
        self,
        *,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        season: Season,
        match: Match,
        expected: float,
        mmr: float,
        moment: datetime,
    ) -> OpEvent:
        """Derrota de OP do ausente, uma vez por partida (§2.8).

        O no-show nunca gera OP positivo: a fórmula de derrota é aplicada mesmo
        quando a equipe dele venceu. Em colocação a derrota vale 0 OP e não
        conta partida de colocação, porque o MMR/``season_placements`` não foi
        aplicado; o evento fica registrado para auditoria e idempotência.
        """

        state = self._state_for(user_id, format_id, season.id, moment)
        op_before = state.op
        elo_before = state.elo
        subdivision_before = state.subdivision
        delta = 0
        convergence: int | None = None

        if state.placed_at is not None:
            if state.elo is None:
                raise OpNotApplicable("estado colocado sem elo")
            outcome = delta_for(
                expected=expected,
                result="LOSS",
                mmr=mmr,
                elo=state.elo,
                subdivision=state.subdivision,
            )
            position = apply_carry(
                elo=state.elo,
                subdivision=state.subdivision,
                op=state.op,
                delta=outcome.delta,
            )
            delta = outcome.delta
            convergence = outcome.convergence
            state.elo = position.elo
            state.subdivision = position.subdivision
            state.op = position.op

        state.updated_at = moment
        event = OpEvent(
            user_id=user_id,
            format_id=format_id,
            season_id=season.id,
            match_id=match.id,
            event_type=EVENT_NO_SHOW,
            delta=delta,
            op_before=op_before,
            op_after=state.op,
            elo_before=elo_before,
            elo_after=state.elo,
            subdivision_before=subdivision_before,
            subdivision_after=state.subdivision,
            convergence=convergence,
            in_legend_after=state.lenda,
            expected=Decimal(str(expected)),
            mmr_before=Decimal(str(mmr)),
            # O MMR do ausente não é alterado; antes e depois são iguais.
            mmr_after=Decimal(str(mmr)),
            created_at=moment,
        )
        self._session.add(event)
        return event

    def _rebalance_legend(
        self,
        *,
        format_id: uuid.UUID,
        season: Season,
        match_id: uuid.UUID,
        moment: datetime,
    ) -> None:
        """Recalcula as 50 vagas da modalidade na mesma transação.

        O conjunto é formado por quem está na Lenda e por quem está em Coroado I.
        Só concorre quem tem pelo menos ``LENDA_MIN_OP``; a saída por queda
        própria (OP abaixo do mínimo) volta a Coroado I mantendo os pontos.
        """

        states = list(
            self._session.scalars(
                select(PlayerSeasonOp)
                .where(
                    PlayerSeasonOp.season_id == season.id,
                    PlayerSeasonOp.format_id == format_id,
                    or_(
                        PlayerSeasonOp.lenda.is_(True),
                        and_(
                            PlayerSeasonOp.elo == COROADO_ELO,
                            PlayerSeasonOp.subdivision == COROADO_I_SUBDIVISION,
                        ),
                    ),
                )
                .order_by(PlayerSeasonOp.user_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        if not states:
            return

        eligible = [state for state in states if state.op >= LENDA_MIN_OP]
        user_ids = [state.user_id for state in eligible]
        accounts: dict[uuid.UUID, float] = (
            {
                account.user_id: account.rating
                for account in self._session.scalars(
                    select(RatingAccount).where(
                        RatingAccount.format_id == format_id,
                        RatingAccount.user_id.in_(user_ids),
                    )
                )
            }
            if user_ids
            else {}
        )
        wins = self._season_wins(format_id, season, user_ids)
        candidates = [
            LegendCandidate(
                user_id=state.user_id,
                op=state.op,
                mmr=accounts.get(state.user_id),
                wins=wins.get(state.user_id, 0),
                arrived_at=(state.legend_joined_at if state.lenda else state.entered_coroado_i_at),
            )
            for state in eligible
        ]
        members = select_legend_members(candidates)

        for state in states:
            should_be = state.user_id in members
            if should_be and not state.lenda:
                self._change_legend(
                    state=state,
                    format_id=format_id,
                    season_id=season.id,
                    match_id=match_id,
                    moment=moment,
                    enter=True,
                )
            elif not should_be and state.lenda:
                self._change_legend(
                    state=state,
                    format_id=format_id,
                    season_id=season.id,
                    match_id=match_id,
                    moment=moment,
                    enter=False,
                )

    def _change_legend(
        self,
        *,
        state: PlayerSeasonOp,
        format_id: uuid.UUID,
        season_id: uuid.UUID,
        match_id: uuid.UUID,
        moment: datetime,
        enter: bool,
    ) -> OpEvent:
        elo_before = state.elo
        subdivision_before = state.subdivision
        if enter:
            state.lenda = True
            state.elo = LENDA_ELO
            state.subdivision = None
            state.legend_joined_at = moment
        else:
            state.lenda = False
            state.elo = COROADO_ELO
            state.subdivision = COROADO_I_SUBDIVISION
            state.legend_joined_at = None
            state.entered_coroado_i_at = moment
        state.updated_at = moment

        event = OpEvent(
            user_id=state.user_id,
            format_id=format_id,
            season_id=season_id,
            match_id=match_id,
            event_type=EVENT_LEGEND_ENTER if enter else EVENT_LEGEND_EXIT,
            delta=0,
            op_before=state.op,
            op_after=state.op,
            elo_before=elo_before,
            elo_after=state.elo,
            subdivision_before=subdivision_before,
            subdivision_after=state.subdivision,
            in_legend_after=enter,
            created_at=moment,
        )
        self._session.add(event)
        return event

    def _season_wins(
        self,
        format_id: uuid.UUID,
        season: Season,
        user_ids: list[uuid.UUID],
    ) -> dict[uuid.UUID, int]:
        if not user_ids:
            return {}
        rows = self._session.execute(
            select(RatingEvent.user_id, func.count())
            .where(
                RatingEvent.format_id == format_id,
                RatingEvent.result == "WIN",
                RatingEvent.created_at >= season.starts_at,
                RatingEvent.created_at < season.ends_at,
                RatingEvent.user_id.in_(user_ids),
            )
            .group_by(RatingEvent.user_id)
        )
        return {row[0]: int(row[1]) for row in rows}

    def _reset_pairs(self, previous_season_id: uuid.UUID) -> set[tuple[uuid.UUID, uuid.UUID]]:
        pairs: set[tuple[uuid.UUID, uuid.UUID]] = set()
        for row in self._session.execute(select(RatingAccount.user_id, RatingAccount.format_id)):
            pairs.add((row[0], row[1]))
        for row in self._session.execute(
            select(PlayerSeasonOp.user_id, PlayerSeasonOp.format_id).where(
                PlayerSeasonOp.season_id == previous_season_id
            )
        ):
            pairs.add((row[0], row[1]))
        return pairs

    def _lock_season(self, season_id: uuid.UUID) -> Season:
        season = self._session.get(
            Season,
            season_id,
            with_for_update=True,
            populate_existing=True,
        )
        if season is None:
            raise OpNotApplicable("temporada não encontrada")
        return season

    def _state_for(
        self,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        season_id: uuid.UUID,
        moment: datetime,
    ) -> PlayerSeasonOp:
        key = (user_id, format_id, season_id)
        state = self._session.get(
            PlayerSeasonOp,
            key,
            with_for_update=True,
            populate_existing=True,
        )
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
    "EVENT_LEGEND_ENTER",
    "EVENT_LEGEND_EXIT",
    "EVENT_NO_SHOW",
    "EVENT_PLACEMENT",
    "EVENT_RANKED",
    "EVENT_SEASON_RESET",
    "OpApplicationResult",
    "OpLeaderboardRow",
    "OpNotApplicable",
    "OpService",
    "OpSnapshot",
    "SeasonResetResult",
]
