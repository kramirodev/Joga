"""Regras do lobby fechado (ADR 0081, Fase 1) e da enquete (Fase 2A).

Invariantes da Fase 1:

- criar um lobby só para convidados (``CLOSED``) é grátis; abrir à fila casual
  (``AUTO``/``APPROVAL``) reserva uma Chave de Lobby (ADR 0082);
- cada pessoa mantém no máximo um lobby ativo por vez;
- o lobby é sempre casual e nunca entra na fila de matchmaking;
- o dono entra automaticamente e não pode sair, apenas cancelar;
- a capacidade é o total de participantes do formato (sempre par), com
  mínimo de dois jogadores no total;
- criar lobby de quadra **privada** exige do dono o saldo mínimo de tickets
  do formato, e o dono também entra nessa conferência; quadra pública não
  exige tickets;
- entrar em lobby de quadra **privada** exige o mesmo saldo mínimo do formato;
  entrar em lobby de quadra pública não exige tickets (ADR 0055);
- criar e entrar não consomem tickets: o saldo só é verificado, porque a
  cobrança pertence à fase de reserva/pagamento da quadra;
- ninguém além do dono cancela, e cancelar é idempotente;
- depois de ``CONFIRMED`` o lobby é público e imutável: nem o dono cancela nem
  qualquer participante sai; Chave de Lobby e tickets já consumidos só voltam
  por falha da quadra ou da JOGA (cancelamento pela quadra, kick que deixa o
  lobby abaixo do mínimo ou falha na confirmação da reserva), nunca por escolha
  de usuário;
- não há rating, resultado nem MMR neste fluxo.

Invariantes da Fase 2A (ADR 0056):

- a enquete exige ao menos dois participantes ativos e abre por 10 minutos
  controlados pelo servidor, sem extensão;
- uma rodada ``OPEN`` por lobby, garantida também por índice único parcial;
- qualquer participante ativo apura depois do fim da janela;
- a cédula (pública gratuita + faixas da tabela 2D) e os elegíveis são
  congelados na abertura;
- só participante congelado vota; a elegibilidade de categoria é calculada
  pelo saldo do servidor, nunca enviada pelo cliente;
- votar não consome tickets e a apuração não cria reserva, não mexe em MMR e
  não altera o estado do lobby nesta fase;
- quórum de 50% dos elegíveis, maioria estrita na categoria, empate em "quem
  decide" resolve para ``SYSTEM`` e ausência de maioria mantém o estado;
- abrir, votar e apurar são idempotentes.

Não existe hook de missão diária no backend atual. A mutação é isolada em
``join``/``create`` para que a fase de missões possa reagir sem remodelar o
domínio; nenhum evento é inventado agora.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import NoReturn

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from app.modules.analytics.events import QUEUE_MATCH_INVALIDATED, AnalyticsRecorder
from app.modules.bookings.models import Booking
from app.modules.bookings.service import (
    BookingConflict,
    BookingError,
    BookingInvalid,
    BookingService,
    CourtCandidate,
)
from app.modules.closed_lobbies.models import (
    MIN_CLOSED_LOBBY_PLAYERS,
    POLL_DURATION_MINUTES,
    PUBLIC_CATEGORY,
    QUEUE_JOIN_MODES,
    SETTLEMENT_PAYMENT_WINDOW_MINUTES,
    SHARE_OFFER_STEP_PERCENT,
    ClosedLobby,
    ClosedLobbyJoinRequest,
    ClosedLobbyParticipant,
    ClosedLobbyPoll,
    ClosedLobbyPollEligible,
    ClosedLobbyPollOption,
    ClosedLobbyPollVote,
    ClosedLobbySettlement,
    ClosedLobbyShareOffer,
)
from app.modules.closed_lobbies.share_offers import (
    ShareAllocation,
    ShareOfferInput,
    recompute_share_allocation,
    requested_tickets,
)
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.lobby_keys.service import (
    LobbyKeyRequired,
    consume_for_lobby,
    held_key_for_lobby,
    hold_for_lobby,
    release_for_lobby,
)
from app.modules.matches.service import create_match_for_closed_lobby
from app.modules.matchmaking.models import QueueEntry
from app.modules.notifications.service import NotificationService
from app.modules.organizations.models import Organization, OrganizationVenue
from app.modules.outbox.service import OutboxService
from app.modules.pricing.service import (
    BandTicketsNotConfigured,
    PricingBandError,
    list_active_bands,
    resolve_band,
    tickets_for,
)
from app.modules.profile.models import SportFormat, UserSportProfile
from app.modules.tickets.service import (
    consume_ticket_holds,
    hold_tickets,
    paid_tickets_available,
    release_ticket_holds,
    usable_non_paid_tickets,
)
from app.modules.venues.models import VenueSpace

MAX_DURATION_MINUTES = 240

# Referência dos holds do extra da cota solidária (ADR 0083 §2.4). O hold do
# valor devido continua em ``closed_lobby_settlement``; este é separado para
# poder ser liberado sem tocar no consumo do settle.
SHARE_HOLD_REF_TYPE = "closed_lobby_share_offer"


class ClosedLobbyError(Exception):
    """Erro de regra do lobby fechado."""


class LobbyKeyRequiredError(ClosedLobbyError):
    """Falta uma Chave de Lobby AVAILABLE para abrir à fila casual."""


class ActiveLobbyExists(ClosedLobbyError):
    """O dono já tem um lobby não cancelado que ainda não terminou."""


class InvalidFormat(ClosedLobbyError):
    """Formato inexistente, inativo ou incompatível com lobby fechado."""


class InvalidStartTime(ClosedLobbyError):
    """Início no passado ou duração fora do limite."""


class LobbyNotFound(ClosedLobbyError):
    """Lobby inexistente."""


class AlreadyJoined(ClosedLobbyError):
    """O jogador já está no lobby; repetir não duplica a vaga."""


class LobbyFull(ClosedLobbyError):
    """Sem vagas para entrar."""


class LobbyCancelled(ClosedLobbyError):
    """Lobby cancelado não aceita entrar, sair nem cancelar de novo."""


class LobbyNotOpen(ClosedLobbyError):
    """Estado que não aceita entrada/saída nesta fase (quadra/confirmado)."""


class NotMember(ClosedLobbyError):
    """O jogador não participa do lobby."""


class OwnerCannotLeave(ClosedLobbyError):
    """O dono não abandona o próprio lobby; ele cancela."""


class NotOwner(ClosedLobbyError):
    """Somente o dono cancela."""


class CannotCancelConfirmed(ClosedLobbyError):
    """Lobby ``CONFIRMED`` é público e imutável: não se cancela nem se abandona.

    Chave de Lobby e tickets já consumidos só retornam por falha da quadra ou da
    JOGA (fluxos de sistema), nunca por escolha de usuário depois da confirmação.
    """


class TicketRuleUnavailable(ClosedLobbyError):
    """Nenhuma faixa ativa tem regra de tickets para o tamanho do time."""


class InsufficientTickets(ClosedLobbyError):
    """Saldo insuficiente para a partida mais barata do formato."""

    def __init__(self, *, required: int, available: int) -> None:
        super().__init__("insufficient_tickets")
        self.required = required
        self.available = available
        self.missing = max(0, required - available)


class PollNotFound(ClosedLobbyError):
    """O lobby ainda não tem enquete ou a rodada não existe."""


class PollAlreadyActive(ClosedLobbyError):
    """Já existe uma rodada aberta; cada lobby tem uma por vez."""


class PollNeedsParticipants(ClosedLobbyError):
    """A enquete exige pelo menos dois participantes ativos na abertura."""


class PollNotOpen(ClosedLobbyError):
    """A rodada existe, mas já foi apurada e não aceita voto."""


class PollWindowClosed(ClosedLobbyError):
    """A janela de votação terminou no relógio do servidor."""


class PollWindowOpen(ClosedLobbyError):
    """A apuração só pode ocorrer depois do fim da janela."""


class PollNotEligible(ClosedLobbyError):
    """O jogador não estava entre os participantes congelados na abertura."""


class InvalidPollCategory(ClosedLobbyError):
    """A categoria não está na cédula desta rodada."""


class PollNotExecuted(ClosedLobbyError):
    """A quadra só é escolhida depois da apuração da enquete."""


class PollWithoutCategory(ClosedLobbyError):
    """A apuração terminou sem categoria vencedora (quórum ou maioria)."""


class CourtNotSelectable(ClosedLobbyError):
    """O estado do lobby não aceita escolha de quadra."""


class CourtAlreadySelected(ClosedLobbyError):
    """A quadra do lobby já foi escolhida em outra confirmação."""


class CourtNeedsParticipants(ClosedLobbyError):
    """Escolher a quadra exige ao menos dois participantes ativos."""


class CourtSpaceUnavailable(ClosedLobbyError):
    """O espaço pedido não está disponível na janela do lobby."""


class CourtSpaceOutOfCategory(ClosedLobbyError):
    """O espaço pedido não pertence à categoria vencedora."""


class InvalidCourtChoice(ClosedLobbyError):
    """O cliente enviou (ou omitiu) ``space_id`` fora do modo vencedor."""


class SettlementNotFound(ClosedLobbyError):
    """A quadra privada ainda não gerou rateio para este jogador."""


class SettlementNotPending(ClosedLobbyError):
    """O rateio não está pendente: já foi pago, cancelado ou removido."""


class SettlementNotAvailable(ClosedLobbyError):
    """O lobby não está na etapa de pagamento da quadra."""


class CannotKickOwner(ClosedLobbyError):
    """O criador não pode ser removido do próprio lobby."""


class KickTargetNotFound(ClosedLobbyError):
    """O alvo do kick não é participante ativo do lobby."""


class InvalidQueueJoinMode(ClosedLobbyError):
    """Modo de entrada pela fila desconhecido."""


class ApprovalRequired(ClosedLobbyError):
    """Lobby em ``APPROVAL`` exige pedido de entrada, não entra direto."""


class JoinModeNotApproval(ClosedLobbyError):
    """Pedido de entrada só existe em lobby com ``queue_join_mode = APPROVAL``."""


class JoinRequestNotFound(ClosedLobbyError):
    """Pedido de entrada inexistente neste lobby."""


class JoinRequestAlreadyPending(ClosedLobbyError):
    """Já existe pedido ``PENDING`` do mesmo jogador para o lobby."""


class JoinRequestNotPending(ClosedLobbyError):
    """Pedido já foi aprovado, recusado ou cancelado."""


class SettlementBookingConflict(ClosedLobbyError):
    """A reserva recusou a quitação depois da conferência do rateio."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class ShareOfferNotAvailable(ClosedLobbyError):
    """O lobby ainda não tem rateio em tickets para receber oferta."""


class ShareOfferWindowClosed(ClosedLobbyError):
    """O rateio já fechou ou travou: oferta e retirada não são aceitas."""


class InvalidShareOfferStep(ClosedLobbyError):
    """O percentual não é positivo nem múltiplo do passo de 5%."""


class ShareOfferAboveCap(ClosedLobbyError):
    """Não há cota alheia suficiente para absorver a oferta."""

    def __init__(self, *, max_tickets: int) -> None:
        super().__init__("share_offer_above_cap")
        self.max_tickets = max_tickets


class ShareOfferNotFound(ClosedLobbyError):
    """Oferta inexistente neste lobby ou de outro participante."""


class ShareOfferNotActive(ClosedLobbyError):
    """A oferta já foi retirada ou anulada."""


def validate_share_offer_percent(percent: int) -> int:
    """Valida o passo de 5% e devolve o percentual normalizado."""

    if percent <= 0 or percent > 100 or percent % SHARE_OFFER_STEP_PERCENT != 0:
        raise InvalidShareOfferStep
    return percent


def split_settlement_tickets(
    total_tickets: int,
    payment_split: str,
    owner_id: uuid.UUID,
    user_ids: list[uuid.UUID],
) -> dict[uuid.UUID, int]:
    """Divide o total de tickets da quadra conforme o modo de pagamento.

    ``OWNER_100``: o criador paga tudo e os demais ficam com zero.
    ``OWNER_50``: o criador paga ``ceil(total/2)``; a outra metade é dividida
    entre os demais e a sobra da divisão fica com eles (o criador nunca fica
    abaixo dos 50%). Sem demais, o criador paga tudo.
    ``ALL``: divisão igual entre todos e a sobra vai para o criador.

    A soma dos valores é sempre o total informado. A ordem dos participantes é
    preservada na distribuição da sobra para manter o resultado determinístico.
    """

    ordered = list(dict.fromkeys(user_ids))
    if owner_id not in ordered:
        ordered.insert(0, owner_id)
    shares = {user_id: 0 for user_id in ordered}
    total = max(0, total_tickets)
    if total == 0:
        return shares

    if payment_split == "OWNER_100":
        shares[owner_id] = total
        return shares

    if payment_split == "OWNER_50":
        owner_share = (total + 1) // 2
        others = [user_id for user_id in ordered if user_id != owner_id]
        if not others:
            shares[owner_id] = total
            return shares
        shares[owner_id] = owner_share
        rest = total - owner_share
        base, remainder = divmod(rest, len(others))
        for user_id in others:
            shares[user_id] = base
        for user_id in others[:remainder]:
            shares[user_id] += 1
        return shares

    # ALL (validado pelo contrato e pelo banco; qualquer outro valor cai aqui).
    base, remainder = divmod(total, len(ordered))
    for user_id in ordered:
        shares[user_id] = base
    shares[owner_id] += remainder
    return shares


def minimum_tickets_for_format(session: Session, team_size: int) -> int:
    """Tickets por vaga da partida mais barata do formato.

    A tabela 2D é a fonte: 5x5 econômica dia = 5, 6x6 = 4, 3x3 = 8. Faixas
    sem célula para o tamanho do time são ignoradas; se nenhuma faixa ativa
    tiver regra, o lobby fechado recusa a operação em vez de inventar preço.
    """

    values: list[int] = []
    for band in list_active_bands(session):
        try:
            values.append(tickets_for(session, band.id, team_size))
        except BandTicketsNotConfigured:
            continue
    if not values:
        raise TicketRuleUnavailable
    return min(values)


def ticket_balance(session: Session, user_id: uuid.UUID, *, now: datetime | None = None) -> int:
    """Saldo exibido/verificado, sem consumir e sem exigir caixa do ledger."""

    return paid_tickets_available(session, user_id) + usable_non_paid_tickets(
        session, user_id, now=now
    )


def _profile_level(session: Session, user_id: uuid.UUID, format_id: uuid.UUID) -> str | None:
    return session.scalars(
        select(UserSportProfile.level).where(
            UserSportProfile.user_id == user_id,
            UserSportProfile.format_id == format_id,
        )
    ).first()


class ClosedLobbyService:
    """Casos de uso do lobby fechado, todos transacionais na sessão recebida."""

    def __init__(self, session: Session) -> None:
        self.session = session

    def create(
        self,
        owner_id: uuid.UUID,
        *,
        format_id: uuid.UUID,
        court_type: str,
        payment_split: str,
        level: str | None,
        scheduled_start_at: datetime,
        duration_minutes: int | None = None,
        queue_join_mode: str = "CLOSED",
        now: datetime | None = None,
    ) -> ClosedLobby:
        moment = ensure_utc(now or utcnow())
        if queue_join_mode not in QUEUE_JOIN_MODES:
            raise InvalidQueueJoinMode
        active = self.session.scalar(
            select(func.count(ClosedLobby.id)).where(
                ClosedLobby.owner_id == owner_id,
                ClosedLobby.status != "CANCELLED",
                ClosedLobby.scheduled_end_at > moment,
            )
        )
        if active:
            raise ActiveLobbyExists

        sport_format = self.session.get(SportFormat, format_id)
        if sport_format is None or not sport_format.active:
            raise InvalidFormat
        if (
            sport_format.total_participants < MIN_CLOSED_LOBBY_PLAYERS
            or sport_format.total_participants % 2 != 0
        ):
            raise InvalidFormat

        start = ensure_utc(scheduled_start_at)
        if start <= moment:
            raise InvalidStartTime
        duration = (
            duration_minutes if duration_minutes is not None else sport_format.duration_minutes
        )
        if duration <= 0 or duration > MAX_DURATION_MINUTES:
            raise InvalidStartTime

        if court_type == "PRIVATE":
            required = minimum_tickets_for_format(self.session, sport_format.team_size)
            available = ticket_balance(self.session, owner_id, now=moment)
            if available < required:
                raise InsufficientTickets(required=required, available=available)

        chosen_level = level or _profile_level(self.session, owner_id, format_id) or "intermediate"

        lobby = ClosedLobby(
            owner_id=owner_id,
            format_id=sport_format.id,
            format_version=sport_format.version,
            court_type=court_type,
            payment_split=payment_split,
            status="OPEN",
            queue_join_mode=queue_join_mode,
            level=chosen_level,
            scheduled_start_at=start,
            scheduled_end_at=start + timedelta(minutes=duration),
            duration_minutes=duration,
            min_players=MIN_CLOSED_LOBBY_PLAYERS,
            max_players=sport_format.total_participants,
        )
        self.session.add(lobby)
        self.session.flush()
        if queue_join_mode != "CLOSED":
            try:
                hold_for_lobby(
                    self.session,
                    user_id=owner_id,
                    lobby_id=lobby.id,
                    now=moment,
                    actor_user_id=owner_id,
                )
            except LobbyKeyRequired:
                raise LobbyKeyRequiredError from None
        self.session.add(
            ClosedLobbyParticipant(
                lobby_id=lobby.id,
                user_id=owner_id,
                team=1,
                level=chosen_level,
            )
        )
        self.session.flush()
        return lobby

    def search(
        self,
        *,
        sport_id: uuid.UUID | None = None,
        format_id: uuid.UUID | None = None,
        court_type: str | None = None,
        level: str | None = None,
        queue_join_mode: str | None = None,
        starts_after: datetime | None = None,
        starts_before: datetime | None = None,
        limit: int = 20,
        offset: int = 0,
        now: datetime | None = None,
    ) -> tuple[list[ClosedLobby], int]:
        """Busca paginada; nunca inclui cancelado ou lobby já encerrado."""

        moment = ensure_utc(now or utcnow())
        conditions: list[ColumnElement[bool]] = [
            ClosedLobby.status != "CANCELLED",
            ClosedLobby.scheduled_end_at > moment,
        ]
        if sport_id is not None:
            conditions.append(SportFormat.sport_id == sport_id)
        if format_id is not None:
            conditions.append(ClosedLobby.format_id == format_id)
        if court_type is not None:
            conditions.append(ClosedLobby.court_type == court_type)
        if level is not None:
            conditions.append(ClosedLobby.level == level)
        if queue_join_mode is not None:
            conditions.append(ClosedLobby.queue_join_mode == queue_join_mode)
        if starts_after is not None:
            conditions.append(ClosedLobby.scheduled_start_at >= ensure_utc(starts_after))
        if starts_before is not None:
            conditions.append(ClosedLobby.scheduled_start_at <= ensure_utc(starts_before))

        total = int(
            self.session.scalar(
                select(func.count())
                .select_from(ClosedLobby)
                .join(SportFormat, SportFormat.id == ClosedLobby.format_id)
                .where(*conditions)
            )
            or 0
        )
        rows = list(
            self.session.scalars(
                select(ClosedLobby)
                .join(SportFormat, SportFormat.id == ClosedLobby.format_id)
                .where(*conditions)
                .order_by(ClosedLobby.scheduled_start_at.asc(), ClosedLobby.id.asc())
                .limit(limit)
                .offset(offset)
            ).all()
        )
        return rows, total

    def get(self, lobby_id: uuid.UUID) -> ClosedLobby:
        lobby = self.session.get(ClosedLobby, lobby_id)
        if lobby is None:
            raise LobbyNotFound
        return lobby

    def participants(self, lobby_id: uuid.UUID) -> list[ClosedLobbyParticipant]:
        return list(
            self.session.scalars(
                select(ClosedLobbyParticipant)
                .where(ClosedLobbyParticipant.lobby_id == lobby_id)
                .order_by(ClosedLobbyParticipant.created_at.asc(), ClosedLobbyParticipant.id.asc())
            ).all()
        )

    def participant_count(self, lobby_id: uuid.UUID) -> int:
        return int(
            self.session.scalar(
                select(func.count())
                .select_from(ClosedLobbyParticipant)
                .where(ClosedLobbyParticipant.lobby_id == lobby_id)
            )
            or 0
        )

    def _lock(self, lobby_id: uuid.UUID) -> ClosedLobby:
        lobby = self.session.scalars(
            select(ClosedLobby).where(ClosedLobby.id == lobby_id).with_for_update()
        ).first()
        if lobby is None:
            raise LobbyNotFound
        return lobby

    def join(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobby:
        """Entra sem consumir tickets; recusa cheio, cancelado e duplicado.

        Em ``APPROVAL`` a entrada direta é recusada: o jogador precisa criar
        um pedido e o dono aprovar.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.queue_join_mode == "APPROVAL":
            raise ApprovalRequired
        return self._add_participant(lobby, user_id, moment)

    def _add_participant(
        self,
        lobby: ClosedLobby,
        user_id: uuid.UUID,
        moment: datetime,
    ) -> ClosedLobby:
        """Regra única de ocupação de vaga, usada por ``join`` e pela aprovação."""

        lobby_id = lobby.id
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        if lobby.status == "FULL":
            raise LobbyFull
        if lobby.status != "OPEN":
            raise LobbyNotOpen

        existing = self.session.scalars(
            select(ClosedLobbyParticipant.id).where(
                ClosedLobbyParticipant.lobby_id == lobby_id,
                ClosedLobbyParticipant.user_id == user_id,
            )
        ).first()
        if existing is not None:
            raise AlreadyJoined

        count = self.participant_count(lobby_id)
        if count >= lobby.max_players:
            raise LobbyFull

        sport_format = self.session.get(SportFormat, lobby.format_id)
        if sport_format is None:
            raise InvalidFormat
        if lobby.court_type == "PRIVATE":
            required = minimum_tickets_for_format(self.session, sport_format.team_size)
            available = ticket_balance(self.session, user_id, now=moment)
            if available < required:
                raise InsufficientTickets(required=required, available=available)

        team_one = int(
            self.session.scalar(
                select(func.count())
                .select_from(ClosedLobbyParticipant)
                .where(
                    ClosedLobbyParticipant.lobby_id == lobby_id,
                    ClosedLobbyParticipant.team == 1,
                )
            )
            or 0
        )
        team = 1 if team_one <= count - team_one else 2
        profile_level = _profile_level(self.session, user_id, lobby.format_id)
        self.session.add(
            ClosedLobbyParticipant(
                lobby_id=lobby.id,
                user_id=user_id,
                team=team,
                level=profile_level or lobby.level,
            )
        )
        self.session.flush()
        if count + 1 >= lobby.max_players:
            lobby.status = "FULL"
        self.session.flush()
        return lobby

    def leave(self, lobby_id: uuid.UUID, user_id: uuid.UUID) -> ClosedLobby:
        lobby = self._lock(lobby_id)
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        if lobby.status == "CONFIRMED":
            # Público e imutável: nem o dono nem participante sai; chave e
            # tickets só voltam por falha da quadra/JOGA.
            raise CannotCancelConfirmed
        if lobby.status not in {"OPEN", "FULL"}:
            raise LobbyNotOpen
        if lobby.owner_id == user_id:
            raise OwnerCannotLeave

        participant = self.session.scalars(
            select(ClosedLobbyParticipant).where(
                ClosedLobbyParticipant.lobby_id == lobby_id,
                ClosedLobbyParticipant.user_id == user_id,
            )
        ).first()
        if participant is None:
            raise NotMember

        if self.share_offers(lobby_id):
            self._void_share_offers_for_user(
                lobby,
                user_id,
                utcnow(),
                reason="left",
            )
        self.session.delete(participant)
        self.session.flush()
        if lobby.status == "FULL":
            lobby.status = "OPEN"
        self.session.flush()
        return lobby

    def cancel(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobby:
        """Somente o dono cancela; repetir o cancelamento devolve o estado.

        Lobby ``CONFIRMED`` é público e imutável: nenhum usuário (dono incluído)
        cancela depois da confirmação. A liberação de reserva, Chave de Lobby e
        tickets fica restrita aos fluxos de falha do sistema.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != user_id:
            raise NotOwner
        if lobby.status == "CANCELLED":
            return lobby
        if lobby.status == "CONFIRMED":
            raise CannotCancelConfirmed
        if lobby.booking_id is not None:
            # A reserva ainda não confirmada não pode ficar órfã bloqueando a
            # quadra; cancelar o lobby libera o espaço. Nenhum ticket foi
            # consumido nesta fase.
            BookingService(self.session).cancel_by_system(
                lobby.booking_id,
                reason="closed_lobby_cancelled",
                now=moment,
            )

        self._release_settlement_holds(lobby.id)
        self._void_all_share_offers(lobby, moment, reason="cancelled")
        release_for_lobby(
            self.session,
            lobby.id,
            now=moment,
            actor_user_id=user_id,
        )
        lobby.status = "CANCELLED"
        lobby.cancelled_at = moment
        self._emit_queue_match_invalidated(lobby, moment, reason="closed_lobby_cancelled")
        self.session.flush()
        return lobby

    def _emit_queue_match_invalidated(
        self,
        lobby: ClosedLobby,
        moment: datetime,
        *,
        reason: str,
    ) -> None:
        """Avisa a Outbox que o encaixe da fila neste lobby deixou de valer.

        A entrada continua ``matched`` (o status não é reescrito por um evento
        de analytics), mas o funil recebe ``queue_match_invalidated`` uma vez
        por entrada, com o mesmo ``moment`` da transição.
        """
        analytics = AnalyticsRecorder(self.session)
        entries = list(
            self.session.scalars(
                select(QueueEntry).where(
                    QueueEntry.closed_lobby_id == lobby.id,
                    QueueEntry.status == "matched",
                )
            )
        )
        for entry in entries:
            analytics.record(
                event_name=QUEUE_MATCH_INVALIDATED,
                event_id=f"{entry.id}:match_invalidated",
                user_id=entry.user_id,
                occurred_at=moment,
                properties={
                    "entry_id": str(entry.id),
                    "lobby_id": None,
                    "closed_lobby_id": str(lobby.id),
                    "reason": reason,
                },
            )

    # ------------------------------------------------------------------
    # Entrada pela fila casual (ADR 0081, fase 2B3)
    # ------------------------------------------------------------------

    def set_queue_join_mode(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        mode: str,
        *,
        now: datetime | None = None,
    ) -> ClosedLobby:
        """Só o dono altera, e só enquanto o lobby está ``OPEN`` ou ``FULL``.

        Sair de ``APPROVAL`` encerra os pedidos pendentes como ``DECLINED`` para
        que não fiquem aprováveis depois de o modo deixar de existir.
        """

        if mode not in QUEUE_JOIN_MODES:
            raise InvalidQueueJoinMode
        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != user_id:
            raise NotOwner
        if lobby.status not in {"OPEN", "FULL"}:
            raise LobbyNotOpen
        if lobby.queue_join_mode == mode:
            return lobby
        if lobby.queue_join_mode == "APPROVAL" and mode != "APPROVAL":
            pending = self.session.scalars(
                select(ClosedLobbyJoinRequest).where(
                    ClosedLobbyJoinRequest.lobby_id == lobby_id,
                    ClosedLobbyJoinRequest.status == "PENDING",
                )
            ).all()
            for request in pending:
                request.status = "DECLINED"
                request.decided_by = user_id
                request.decided_at = moment
        if (
            lobby.queue_join_mode == "CLOSED"
            and mode != "CLOSED"
            and held_key_for_lobby(self.session, lobby.id) is None
        ):
            # Abrir à fila depois da criação também exige reservar a chave.
            try:
                hold_for_lobby(
                    self.session,
                    user_id=user_id,
                    lobby_id=lobby.id,
                    now=moment,
                    actor_user_id=user_id,
                )
            except LobbyKeyRequired:
                raise LobbyKeyRequiredError from None
        elif lobby.queue_join_mode != "CLOSED" and mode == "CLOSED":
            # Fechar antes do consumo devolve a chave. Se já foi consumida,
            # release_for_lobby não encontra HELD e não devolve.
            release_for_lobby(
                self.session,
                lobby.id,
                now=moment,
                actor_user_id=user_id,
            )
        lobby.queue_join_mode = mode
        self.session.flush()
        return lobby

    def suggestions(
        self,
        *,
        format_id: uuid.UUID | None = None,
        starts_after: datetime | None = None,
        starts_before: datetime | None = None,
        limit: int = 20,
        now: datetime | None = None,
    ) -> list[ClosedLobby]:
        """Lobbies abertos à fila casual, com vaga, para o formato e a janela.

        ``CLOSED`` nunca aparece. ``APPROVAL`` aparece para o jogador pedir; o
        encaixe automático só acontece em ``AUTO``.
        """

        moment = ensure_utc(now or utcnow())
        participant_count = (
            select(func.count(ClosedLobbyParticipant.id))
            .where(ClosedLobbyParticipant.lobby_id == ClosedLobby.id)
            .correlate(ClosedLobby)
            .scalar_subquery()
        )
        conditions: list[ColumnElement[bool]] = [
            ClosedLobby.status == "OPEN",
            ClosedLobby.queue_join_mode.in_(("AUTO", "APPROVAL")),
            ClosedLobby.scheduled_start_at > moment,
            participant_count < ClosedLobby.max_players,
        ]
        if format_id is not None:
            conditions.append(ClosedLobby.format_id == format_id)
        if starts_after is not None:
            conditions.append(ClosedLobby.scheduled_start_at >= ensure_utc(starts_after))
        if starts_before is not None:
            conditions.append(ClosedLobby.scheduled_start_at <= ensure_utc(starts_before))
        return list(
            self.session.scalars(
                select(ClosedLobby)
                .where(*conditions)
                .order_by(ClosedLobby.scheduled_start_at.asc(), ClosedLobby.id.asc())
                .limit(max(1, min(limit, 50)))
            ).all()
        )

    def request_join(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyJoinRequest:
        """Cria pedido ``PENDING`` em lobby ``APPROVAL``; não ocupa vaga."""

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        if lobby.status == "FULL":
            raise LobbyFull
        if lobby.status != "OPEN":
            raise LobbyNotOpen
        if lobby.queue_join_mode != "APPROVAL":
            raise JoinModeNotApproval

        existing_participant = self.session.scalars(
            select(ClosedLobbyParticipant.id).where(
                ClosedLobbyParticipant.lobby_id == lobby_id,
                ClosedLobbyParticipant.user_id == user_id,
            )
        ).first()
        if existing_participant is not None:
            raise AlreadyJoined
        existing_request = self.session.scalars(
            select(ClosedLobbyJoinRequest.id).where(
                ClosedLobbyJoinRequest.lobby_id == lobby_id,
                ClosedLobbyJoinRequest.user_id == user_id,
                ClosedLobbyJoinRequest.status == "PENDING",
            )
        ).first()
        if existing_request is not None:
            raise JoinRequestAlreadyPending

        sport_format = self.session.get(SportFormat, lobby.format_id)
        if sport_format is None:
            raise InvalidFormat
        if lobby.court_type == "PRIVATE":
            required = minimum_tickets_for_format(self.session, sport_format.team_size)
            available = ticket_balance(self.session, user_id, now=moment)
            if available < required:
                raise InsufficientTickets(required=required, available=available)

        request = ClosedLobbyJoinRequest(
            lobby_id=lobby_id,
            user_id=user_id,
            status="PENDING",
        )
        self.session.add(request)
        self.session.flush()
        return request

    def join_requests(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        status: str | None = None,
    ) -> list[ClosedLobbyJoinRequest]:
        """O dono vê todos os pedidos; os demais veem apenas os próprios."""

        lobby = self.get(lobby_id)
        conditions: list[ColumnElement[bool]] = [ClosedLobbyJoinRequest.lobby_id == lobby_id]
        if lobby.owner_id != user_id:
            conditions.append(ClosedLobbyJoinRequest.user_id == user_id)
        if status is not None:
            conditions.append(ClosedLobbyJoinRequest.status == status)
        return list(
            self.session.scalars(
                select(ClosedLobbyJoinRequest)
                .where(*conditions)
                .order_by(
                    ClosedLobbyJoinRequest.created_at.asc(),
                    ClosedLobbyJoinRequest.id.asc(),
                )
            ).all()
        )

    def _lock_join_request(
        self,
        lobby_id: uuid.UUID,
        request_id: uuid.UUID,
    ) -> ClosedLobbyJoinRequest:
        request = self.session.scalars(
            select(ClosedLobbyJoinRequest)
            .where(
                ClosedLobbyJoinRequest.id == request_id,
                ClosedLobbyJoinRequest.lobby_id == lobby_id,
            )
            .with_for_update()
        ).first()
        if request is None:
            raise JoinRequestNotFound
        return request

    def approve_join_request(
        self,
        lobby_id: uuid.UUID,
        request_id: uuid.UUID,
        owner_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyJoinRequest:
        """Aprova um pedido; a ocupação segue ``join`` (limite e tickets)."""

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != owner_id:
            raise NotOwner
        request = self._lock_join_request(lobby_id, request_id)
        if request.status != "PENDING":
            raise JoinRequestNotPending
        self._add_participant(lobby, request.user_id, moment)
        request.status = "APPROVED"
        request.decided_by = owner_id
        request.decided_at = moment
        self.session.flush()
        return request

    def decline_join_request(
        self,
        lobby_id: uuid.UUID,
        request_id: uuid.UUID,
        owner_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyJoinRequest:
        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != owner_id:
            raise NotOwner
        request = self._lock_join_request(lobby_id, request_id)
        if request.status != "PENDING":
            raise JoinRequestNotPending
        request.status = "DECLINED"
        request.decided_by = owner_id
        request.decided_at = moment
        self.session.flush()
        return request

    def cancel_join_request(
        self,
        lobby_id: uuid.UUID,
        request_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyJoinRequest:
        """O próprio jogador retira o pedido pendente."""

        moment = ensure_utc(now or utcnow())
        request = self._lock_join_request(lobby_id, request_id)
        if request.user_id != user_id:
            raise JoinRequestNotFound
        if request.status == "CANCELLED":
            return request
        if request.status != "PENDING":
            raise JoinRequestNotPending
        request.status = "CANCELLED"
        request.decided_by = user_id
        request.decided_at = moment
        self.session.flush()
        return request

    # ------------------------------------------------------------------
    # Enquete de categoria (ADR 0056, Fase 2A)
    # ------------------------------------------------------------------

    def latest_poll(self, lobby_id: uuid.UUID) -> ClosedLobbyPoll | None:
        """Rodada mais recente do lobby, aberta ou já apurada."""

        return self.session.scalars(
            select(ClosedLobbyPoll)
            .where(ClosedLobbyPoll.lobby_id == lobby_id)
            .order_by(ClosedLobbyPoll.opened_at.desc(), ClosedLobbyPoll.id.desc())
        ).first()

    def poll_options(self, poll_id: uuid.UUID) -> list[ClosedLobbyPollOption]:
        return list(
            self.session.scalars(
                select(ClosedLobbyPollOption)
                .where(ClosedLobbyPollOption.poll_id == poll_id)
                .order_by(
                    ClosedLobbyPollOption.position.asc(),
                    ClosedLobbyPollOption.code.asc(),
                )
            ).all()
        )

    def poll_votes(self, poll_id: uuid.UUID) -> list[ClosedLobbyPollVote]:
        return list(
            self.session.scalars(
                select(ClosedLobbyPollVote)
                .where(ClosedLobbyPollVote.poll_id == poll_id)
                .order_by(
                    ClosedLobbyPollVote.updated_at.asc(),
                    ClosedLobbyPollVote.user_id.asc(),
                )
            ).all()
        )

    def poll_eligible(self, poll_id: uuid.UUID, user_id: uuid.UUID) -> bool:
        """O jogador estava entre os participantes congelados na abertura?"""

        return (
            self.session.scalars(
                select(ClosedLobbyPollEligible.user_id).where(
                    ClosedLobbyPollEligible.poll_id == poll_id,
                    ClosedLobbyPollEligible.user_id == user_id,
                )
            ).first()
            is not None
        )

    def poll_for_member(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> ClosedLobbyPoll:
        """Rodada visível apenas a participantes; não revela existência a estranhos."""

        self._require_member(lobby_id, user_id)
        poll = self.latest_poll(lobby_id)
        if poll is None:
            raise PollNotFound
        return poll

    def _require_member(self, lobby_id: uuid.UUID, user_id: uuid.UUID) -> None:
        self.get(lobby_id)
        member = self.session.scalars(
            select(ClosedLobbyParticipant.id).where(
                ClosedLobbyParticipant.lobby_id == lobby_id,
                ClosedLobbyParticipant.user_id == user_id,
            )
        ).first()
        if member is None:
            raise NotMember

    def _build_poll_options(
        self, lobby: ClosedLobby
    ) -> list[tuple[str, str, int, uuid.UUID | None]]:
        """Cédula congelada: pública gratuita primeiro, depois a tabela 2D."""

        sport_format = self.session.get(SportFormat, lobby.format_id)
        if sport_format is None:
            raise InvalidFormat
        options: list[tuple[str, str, int, uuid.UUID | None]] = [
            (PUBLIC_CATEGORY, "Pública — grátis", 0, None)
        ]
        for band in list_active_bands(self.session):
            try:
                tickets = tickets_for(self.session, band.id, sport_format.team_size)
            except BandTicketsNotConfigured:
                continue
            options.append((band.code, band.label, tickets, band.id))
        return options

    def open_poll(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyPoll:
        """Abre a rodada por 10 minutos e congela cédula e elegíveis.

        Só o dono abre; o lobby precisa estar ``OPEN`` ou ``FULL``, com pelo
        menos dois participantes ativos (ADR 0056 §2.1); uma rodada por vez.
        Não há nova abertura até a rodada anterior ser apurada, para que
        nenhuma janela fique órfã de resultado.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != user_id:
            raise NotOwner
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        if lobby.status not in {"OPEN", "FULL"}:
            raise LobbyNotOpen
        active = self.session.scalars(
            select(ClosedLobbyPoll.id).where(
                ClosedLobbyPoll.lobby_id == lobby_id,
                ClosedLobbyPoll.status == "OPEN",
            )
        ).first()
        if active is not None:
            raise PollAlreadyActive

        participants = self.participants(lobby_id)
        count = len(participants)
        if count < MIN_CLOSED_LOBBY_PLAYERS:
            raise PollNeedsParticipants
        options = self._build_poll_options(lobby)
        quorum = max(1, (count + 1) // 2)
        poll = ClosedLobbyPoll(
            lobby_id=lobby_id,
            opened_by=user_id,
            status="OPEN",
            opened_at=moment,
            closes_at=moment + timedelta(minutes=POLL_DURATION_MINUTES),
            participant_count=count,
            category_eligible_count=count,
            category_quorum=quorum,
            who_decides_quorum=quorum,
        )
        self.session.add(poll)
        self.session.flush()
        for position, (code, label, tickets, band_id) in enumerate(options):
            self.session.add(
                ClosedLobbyPollOption(
                    poll_id=poll.id,
                    code=code,
                    label=label,
                    tickets_per_seat=tickets,
                    pricing_band_id=band_id,
                    position=position,
                )
            )
        for participant in participants:
            self.session.add(
                ClosedLobbyPollEligible(
                    poll_id=poll.id,
                    user_id=participant.user_id,
                    category_eligible=True,
                    who_decides_eligible=True,
                )
            )
        self.session.flush()
        return poll

    def vote(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        category: str,
        who_decides: str,
        now: datetime | None = None,
    ) -> ClosedLobbyPoll:
        """Registra ou substitui o voto dentro da janela, validando o saldo.

        Um voto por participante congelado na abertura. Repetir o mesmo voto é
        idempotente; mudar categoria ou "quem decide" substitui o voto anterior
        e atualiza ``updated_at``. A categoria pública é sempre elegível; nas
        privadas o servidor compara o saldo com os tickets por vaga da cédula.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        self._require_member(lobby_id, user_id)
        poll = self.session.scalars(
            select(ClosedLobbyPoll)
            .where(ClosedLobbyPoll.lobby_id == lobby_id)
            .order_by(ClosedLobbyPoll.opened_at.desc(), ClosedLobbyPoll.id.desc())
            .with_for_update()
        ).first()
        if poll is None:
            raise PollNotFound
        if poll.status != "OPEN":
            raise PollNotOpen
        if moment >= ensure_utc(poll.closes_at):
            raise PollWindowClosed
        if not self.poll_eligible(poll.id, user_id):
            raise PollNotEligible

        option = self.session.scalars(
            select(ClosedLobbyPollOption).where(
                ClosedLobbyPollOption.poll_id == poll.id,
                ClosedLobbyPollOption.code == category,
            )
        ).first()
        if option is None:
            raise InvalidPollCategory
        if option.code != PUBLIC_CATEGORY:
            available = ticket_balance(self.session, user_id, now=moment)
            if available < option.tickets_per_seat:
                raise InsufficientTickets(
                    required=option.tickets_per_seat,
                    available=available,
                )

        existing = self.session.scalars(
            select(ClosedLobbyPollVote)
            .where(
                ClosedLobbyPollVote.poll_id == poll.id,
                ClosedLobbyPollVote.user_id == user_id,
            )
            .with_for_update()
        ).first()
        if existing is None:
            self.session.add(
                ClosedLobbyPollVote(
                    poll_id=poll.id,
                    user_id=user_id,
                    category_code=option.code,
                    who_decides=who_decides,
                )
            )
        elif existing.category_code != option.code or existing.who_decides != who_decides:
            existing.category_code = option.code
            existing.who_decides = who_decides
            existing.updated_at = moment
        self.session.flush()
        return poll

    def execute_poll(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyPoll:
        """Apura a rodada depois da janela e congela o resultado.

        Qualquer participante ativo apura depois do fim da janela; antes do
        fim a operação é recusada. Quórum mínimo de 50% dos elegíveis por
        pergunta (arredondado para cima). Maioria estrita na categoria;
        empate ou ausência de maioria não escolhe categoria. Empate em "quem
        decide" resolve para ``SYSTEM``. Repetir a execução devolve o
        resultado já gravado, sem recalcular.
        """

        moment = ensure_utc(now or utcnow())
        self._lock(lobby_id)
        self._require_member(lobby_id, user_id)
        poll = self.session.scalars(
            select(ClosedLobbyPoll)
            .where(ClosedLobbyPoll.lobby_id == lobby_id)
            .order_by(ClosedLobbyPoll.opened_at.desc(), ClosedLobbyPoll.id.desc())
            .with_for_update()
        ).first()
        if poll is None:
            raise PollNotFound
        if poll.status == "EXECUTED":
            return poll
        if moment < ensure_utc(poll.closes_at):
            raise PollWindowOpen

        category_tally = {
            str(code): int(count)
            for code, count in self.session.execute(
                select(ClosedLobbyPollVote.category_code, func.count())
                .where(ClosedLobbyPollVote.poll_id == poll.id)
                .group_by(ClosedLobbyPollVote.category_code)
            ).all()
        }
        who_tally = {
            str(choice): int(count)
            for choice, count in self.session.execute(
                select(ClosedLobbyPollVote.who_decides, func.count())
                .where(ClosedLobbyPollVote.poll_id == poll.id)
                .group_by(ClosedLobbyPollVote.who_decides)
            ).all()
        }
        category_votes = sum(category_tally.values())
        who_votes = sum(who_tally.values())

        poll.category_votes = category_votes
        poll.who_decides_votes = who_votes
        poll.category_tally = category_tally
        poll.who_decides_tally = who_tally
        poll.executed_at = moment
        poll.executed_by = user_id
        poll.status = "EXECUTED"

        if category_votes < poll.category_quorum or who_votes < poll.who_decides_quorum:
            poll.decision = "NO_QUORUM"
            poll.winning_category = None
            poll.winning_who_decides = None
            poll.reason = "no_quorum"
        else:
            system_votes = who_tally.get("SYSTEM", 0)
            users_votes = who_tally.get("USERS", 0)
            # Empate em "quem decide" resolve para o sistema (ADR 0056 §2.6).
            poll.winning_who_decides = "USERS" if users_votes > system_votes else "SYSTEM"
            winner = next(
                (code for code, count in category_tally.items() if count * 2 > category_votes),
                None,
            )
            if winner is None:
                poll.decision = "NO_MAJORITY"
                poll.winning_category = None
                poll.reason = "no_category_majority"
            else:
                poll.decision = "DECIDED"
                poll.winning_category = winner
                poll.reason = None

        self.session.flush()
        return poll

    # ------------------------------------------------------------------
    # Escolha e reserva da quadra (ADR 0056 §2.5, Fase 2B1)
    # ------------------------------------------------------------------

    def _applied_poll(self, lobby: ClosedLobby) -> ClosedLobbyPoll:
        """Rodada apurada com categoria vencedora; nada mais é escolhível."""

        poll = self.latest_poll(lobby.id)
        if poll is None or poll.status != "EXECUTED":
            raise PollNotExecuted
        if poll.decision != "DECIDED" or not poll.winning_category or not poll.winning_who_decides:
            raise PollWithoutCategory
        return poll

    def _court_seats(self, lobby_id: uuid.UUID) -> int:
        return max(self.participant_count(lobby_id), 1)

    def available_courts(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> tuple[ClosedLobby, ClosedLobbyPoll, list[CourtCandidate]]:
        """Categoria vencedora e espaços disponíveis no horário do lobby."""

        self._require_member(lobby_id, user_id)
        lobby = self.get(lobby_id)
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        poll = self._applied_poll(lobby)
        sport_format = self.session.get(SportFormat, lobby.format_id)
        if sport_format is None:
            raise InvalidFormat
        candidates = BookingService(self.session).court_candidates(
            sport_id=sport_format.sport_id,
            team_size=sport_format.team_size,
            seats=self._court_seats(lobby.id),
            starts_at=lobby.scheduled_start_at,
            ends_at=lobby.scheduled_end_at,
            band_code=poll.winning_category or "",
            exclude_booking_id=lobby.booking_id,
            now=now,
        )
        return lobby, poll, candidates

    def _raise_space_not_candidate(
        self,
        lobby: ClosedLobby,
        poll: ClosedLobbyPoll,
        space_id: uuid.UUID,
    ) -> NoReturn:
        """Distingue espaço indisponível de espaço fora da categoria."""

        space = self.session.get(VenueSpace, space_id)
        if space is None or space.status != "active":
            raise CourtSpaceUnavailable
        venue = self.session.get(OrganizationVenue, space.organization_venue_id)
        if venue is None or venue.status != "active":
            raise CourtSpaceUnavailable
        organization = self.session.get(Organization, venue.organization_id)
        if organization is None or organization.status != "active":
            raise CourtSpaceUnavailable
        bookings = BookingService(self.session)
        try:
            price_cents = bookings._validate_space_window(
                venue,
                space,
                ensure_utc(lobby.scheduled_start_at),
                ensure_utc(lobby.scheduled_end_at),
                check_hold=False,
            )
        except BookingError:  # qualquer falha de janela é indisponível
            raise CourtSpaceUnavailable from None
        is_public = bool(organization.is_platform and venue.is_public)
        if poll.winning_category == PUBLIC_CATEGORY:
            if not is_public or price_cents != 0:
                raise CourtSpaceOutOfCategory
            raise CourtSpaceUnavailable
        if is_public:
            raise CourtSpaceOutOfCategory
        try:
            band = resolve_band(self.session, price_cents)
        except PricingBandError:
            raise CourtSpaceOutOfCategory from None
        if band.code != poll.winning_category:
            raise CourtSpaceOutOfCategory
        raise CourtSpaceUnavailable

    def select_court(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        space_id: uuid.UUID | None = None,
        now: datetime | None = None,
    ) -> ClosedLobby:
        """Aplica o resultado da enquete e reserva a quadra concreta.

        ``SYSTEM``: só o dono confirma e o servidor escolhe o primeiro espaço da
        categoria (distância, depois preço). ``USERS``: qualquer participante
        ativo escolhe um ``space_id`` da lista. Categoria pública gratuita
        confirma sem reserva paga e sem ticket; categoria privada cria o booking
        ``PAYMENT_PENDING`` com rateio igual e para no estado ``COURT_PENDING``.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        self._require_member(lobby_id, user_id)

        if lobby.space_id is not None:
            if space_id is None or space_id == lobby.space_id:
                return lobby
            raise CourtAlreadySelected
        if lobby.status not in {"OPEN", "FULL"}:
            raise CourtNotSelectable

        poll = self._applied_poll(lobby)
        category = poll.winning_category or ""
        chooser = poll.winning_who_decides or ""
        if chooser == "SYSTEM":
            if lobby.owner_id != user_id:
                raise NotOwner
            if space_id is not None:
                raise InvalidCourtChoice
        else:
            if space_id is None:
                raise InvalidCourtChoice

        participants = self.participants(lobby.id)
        if len(participants) < MIN_CLOSED_LOBBY_PLAYERS:
            raise CourtNeedsParticipants
        sport_format = self.session.get(SportFormat, lobby.format_id)
        if sport_format is None:
            raise InvalidFormat

        candidates = BookingService(self.session).court_candidates(
            sport_id=sport_format.sport_id,
            team_size=sport_format.team_size,
            seats=len(participants),
            starts_at=lobby.scheduled_start_at,
            ends_at=lobby.scheduled_end_at,
            band_code=category,
        )
        if space_id is None:
            if not candidates:
                raise CourtSpaceUnavailable
            chosen: CourtCandidate | None = candidates[0]
        else:
            chosen = next(
                (candidate for candidate in candidates if candidate.space.id == space_id),
                None,
            )
            if chosen is None:
                self._raise_space_not_candidate(lobby, poll, space_id)

        assert chosen is not None
        lobby.poll_id = poll.id
        lobby.band_code = category
        lobby.court_chooser = chooser
        lobby.venue_id = chosen.venue.id
        lobby.space_id = chosen.space.id
        lobby.court_selected_at = moment

        if category == PUBLIC_CATEGORY:
            lobby.booking_id = None
            lobby.status = "CONFIRMED"
            consume_for_lobby(self.session, lobby.id, now=moment, actor_user_id=user_id)
            self._ensure_match_for_closed_lobby(lobby, moment)
        else:
            try:
                bundle = BookingService(self.session).create_for_closed_lobby(
                    user_id,
                    closed_lobby_id=lobby.id,
                    organization_venue_id=chosen.venue.id,
                    venue_space_id=chosen.space.id,
                    starts_at=lobby.scheduled_start_at,
                    ends_at=lobby.scheduled_end_at,
                    participant_user_ids=[item.user_id for item in participants],
                    team_size=sport_format.team_size,
                    band_code=category,
                )
            except BookingConflict as exc:
                if exc.code == "space_out_of_category":
                    raise CourtSpaceOutOfCategory from None
                if exc.code == "tickets_not_configured":
                    raise TicketRuleUnavailable from None
                if exc.code == "insufficient_lead_time":
                    raise InvalidStartTime from None
                raise CourtSpaceUnavailable from None
            except BookingInvalid:
                raise CourtSpaceUnavailable from None
            lobby.booking_id = bundle.booking.id
            lobby.status = "COURT_PENDING"
            self._initialize_settlements(lobby, bundle.booking, participants, moment)

        self.session.flush()
        return lobby

    def court_state(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> tuple[ClosedLobby, ClosedLobbyPoll | None, Booking | None]:
        """Estado da quadra visível a participantes, sem expor terceiros."""

        self._require_member(lobby_id, user_id)
        lobby = self.get(lobby_id)
        poll = self.latest_poll(lobby.id)
        booking = self.session.get(Booking, lobby.booking_id) if lobby.booking_id else None
        return lobby, poll, booking

    # ------------------------------------------------------------------
    # Rateio em tickets e kick (ADR 0081 §2.6, Fase 2B2)
    # ------------------------------------------------------------------

    def settlements(self, lobby_id: uuid.UUID) -> list[ClosedLobbySettlement]:
        """Rateio inteiro do lobby, em ordem estável, para uso do dono."""

        return list(
            self.session.scalars(
                select(ClosedLobbySettlement)
                .where(ClosedLobbySettlement.lobby_id == lobby_id)
                .order_by(
                    ClosedLobbySettlement.created_at.asc(),
                    ClosedLobbySettlement.user_id.asc(),
                )
            ).all()
        )

    def _settlement_row(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        lock: bool = False,
    ) -> ClosedLobbySettlement | None:
        statement = select(ClosedLobbySettlement).where(
            ClosedLobbySettlement.lobby_id == lobby_id,
            ClosedLobbySettlement.user_id == user_id,
        )
        if lock:
            statement = statement.with_for_update()
        return self.session.scalars(statement).first()

    def settlement_state(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> tuple[ClosedLobby, list[ClosedLobbySettlement]]:
        """Rateio visível a participantes; o filtro do dono fica na rota."""

        self._require_member(lobby_id, user_id)
        lobby = self.get(lobby_id)
        rows = self.settlements(lobby.id)
        if not rows:
            raise SettlementNotFound
        return lobby, rows

    # ------------------------------------------------------------------
    # Cota solidária (ADR 0083)
    # ------------------------------------------------------------------

    def share_offers(self, lobby_id: uuid.UUID) -> list[ClosedLobbyShareOffer]:
        """Ofertas do lobby em ordem de criação, para cálculo e auditoria."""

        return list(
            self.session.scalars(
                select(ClosedLobbyShareOffer)
                .where(ClosedLobbyShareOffer.lobby_id == lobby_id)
                .order_by(
                    ClosedLobbyShareOffer.created_at.asc(),
                    ClosedLobbyShareOffer.id.asc(),
                )
            ).all()
        )

    def share_allocation(self, lobby: ClosedLobby) -> ShareAllocation:
        """Cotas base/finais correntes, sem alterar o banco."""

        total = self._frozen_ticket_total(lobby)
        participants = self.participants(lobby.id)
        base = split_settlement_tickets(
            total,
            lobby.payment_split,
            lobby.owner_id,
            [item.user_id for item in participants],
        )
        inputs = [
            ShareOfferInput(
                offer_id=offer.id,
                sponsor_id=offer.user_id,
                requested_percent=offer.requested_percent,
                status=offer.status,
            )
            for offer in self.share_offers(lobby.id)
            if offer.status == "ACTIVE"
        ]
        return recompute_share_allocation(total, base, inputs)

    def create_share_offer(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        percent: int,
        now: datetime | None = None,
    ) -> ClosedLobbyShareOffer:
        """Registra a oferta do participante e reaplica todas as ofertas.

        O valor extra fica em hold separado do consumo. A oferta que não cabe
        no cap das cotas alheias é limitada ao cap e marcada como ``capped``;
        se não houver nenhuma cota alheia para abater, a operação é recusada.
        """

        percent = validate_share_offer_percent(percent)
        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        self._require_member(lobby_id, user_id)
        rows = self.settlements(lobby_id)
        self._require_share_window(lobby, rows, moment)

        row = next((item for item in rows if item.user_id == user_id), None)
        if row is None or row.status in {"PAID", "KICKED"}:
            raise ShareOfferWindowClosed

        total = self._frozen_ticket_total(lobby)
        base = self._base_shares(lobby)
        existing = [offer for offer in self.share_offers(lobby_id) if offer.status == "ACTIVE"]
        offer_id = uuid.uuid4()
        inputs = [
            ShareOfferInput(
                offer_id=item.id,
                sponsor_id=item.user_id,
                requested_percent=item.requested_percent,
                status=item.status,
            )
            for item in existing
        ]
        inputs.append(
            ShareOfferInput(
                offer_id=offer_id,
                sponsor_id=user_id,
                requested_percent=percent,
                status="ACTIVE",
            )
        )
        preview = recompute_share_allocation(total, base, inputs)
        outcome = next(
            (item for item in preview.outcomes if item.offer_id == offer_id),
            None,
        )
        cap = sum(
            item.required_tickets
            for item in rows
            if item.user_id != user_id and item.status != "KICKED"
        )
        if outcome is None or outcome.effective_tickets <= 0:
            raise ShareOfferAboveCap(max_tickets=max(0, cap))

        current_held = sum(offer.held_tickets for offer in existing if offer.user_id == user_id)
        available = ticket_balance(self.session, user_id, now=moment) + current_held
        final_quota = preview.final_shares.get(user_id, 0)
        if available < final_quota:
            raise InsufficientTickets(required=final_quota, available=available)

        offer = ClosedLobbyShareOffer(
            id=offer_id,
            lobby_id=lobby.id,
            user_id=user_id,
            requested_percent=percent,
            effective_percent=outcome.effective_percent,
            effective_tickets=outcome.effective_tickets,
            held_tickets=0,
            status="ACTIVE",
            created_at=moment,
        )
        self.session.add(offer)
        self.session.flush()
        self._emit_share_event("share_offer.created", lobby, moment, offer=offer)
        allocation = self._recalculate_share_offers(lobby, moment, reason="offer_created")
        final_quota = allocation.final_shares.get(user_id, 0)
        held_after = sum(
            item.held_tickets for item in self.share_offers(lobby.id) if item.user_id == user_id
        )
        capacity_after = ticket_balance(self.session, user_id, now=moment) + held_after
        if capacity_after < final_quota:
            raise InsufficientTickets(required=final_quota, available=capacity_after)
        if offer.effective_tickets < requested_tickets(total, percent):
            self._emit_share_event(
                "share_offer.capped",
                lobby,
                moment,
                offer=offer,
                requested_tickets=requested_tickets(total, percent),
            )
        return offer

    def withdraw_share_offer(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        offer_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobbyShareOffer:
        """Retira a oferta antes do fechamento e devolve o hold."""

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        self._require_member(lobby_id, user_id)
        rows = self.settlements(lobby_id)
        self._require_share_window(lobby, rows, moment)

        offer = self.session.get(ClosedLobbyShareOffer, offer_id)
        if offer is None or offer.lobby_id != lobby_id or offer.user_id != user_id:
            raise ShareOfferNotFound
        if offer.status != "ACTIVE":
            raise ShareOfferNotActive

        self._release_share_hold(offer, moment, reason="withdrawn")
        offer.status = "WITHDRAWN"
        offer.withdrawn_at = moment
        self.session.flush()
        self._emit_share_event("share_offer.withdrawn", lobby, moment, offer=offer)
        self._recalculate_share_offers(lobby, moment, reason="withdrawn")
        return offer

    def reapply_share_offers(
        self,
        lobby_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ShareAllocation:
        """Reaplica ofertas depois de mudança de composição (saída/substituto)."""

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        return self._recalculate_share_offers(lobby, moment, reason="composition_changed")

    def _base_shares(self, lobby: ClosedLobby) -> dict[uuid.UUID, int]:
        participants = self.participants(lobby.id)
        return split_settlement_tickets(
            self._frozen_ticket_total(lobby),
            lobby.payment_split,
            lobby.owner_id,
            [item.user_id for item in participants],
        )

    def _require_share_window(
        self,
        lobby: ClosedLobby,
        rows: list[ClosedLobbySettlement],
        moment: datetime,
    ) -> None:
        """Oferta/retirada só existem enquanto o rateio está aberto.

        O código não tem um estado separado de "fechamento": o rateio nasce em
        ``COURT_PENDING`` na escolha da quadra. Consideramos aberto até o prazo
        do pagamento e até a primeira quitação; depois disso a oferta trava
        para não reescrever uma parte já paga.
        """

        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        if lobby.booking_id is None or not rows:
            raise ShareOfferNotAvailable
        if lobby.status != "COURT_PENDING":
            raise ShareOfferWindowClosed
        if lobby.payment_deadline is None or moment >= ensure_utc(lobby.payment_deadline):
            raise ShareOfferWindowClosed
        if any(row.status == "PAID" for row in rows):
            raise ShareOfferWindowClosed

    def _recalculate_share_offers(
        self,
        lobby: ClosedLobby,
        moment: datetime,
        *,
        reason: str,
    ) -> ShareAllocation:
        """Reaplica a sequência de ofertas e persiste cotas e holds."""

        total = self._frozen_ticket_total(lobby)
        participants = self.participants(lobby.id)
        active_ids = {item.user_id for item in participants}
        base = split_settlement_tickets(
            total,
            lobby.payment_split,
            lobby.owner_id,
            [item.user_id for item in participants],
        )
        offers = self.share_offers(lobby.id)
        inputs = [
            ShareOfferInput(
                offer_id=offer.id,
                sponsor_id=offer.user_id,
                requested_percent=offer.requested_percent,
                status=offer.status,
            )
            for offer in offers
            if offer.status == "ACTIVE"
        ]
        allocation = recompute_share_allocation(total, base, inputs)
        by_id = {offer.id: offer for offer in offers}

        for offer_id in allocation.voided_offer_ids:
            offer = by_id.get(offer_id)
            if offer is None or offer.status != "ACTIVE":
                continue
            self._release_share_hold(offer, moment, reason="voided")
            offer.status = "VOIDED"
            offer.voided_at = moment
            self._emit_share_event(
                "share_offer.voided",
                lobby,
                moment,
                offer=offer,
                reason=reason,
            )

        for outcome in allocation.outcomes:
            offer = by_id.get(outcome.offer_id)
            if offer is None or offer.status != "ACTIVE":
                continue
            offer.effective_percent = outcome.effective_percent
            offer.effective_tickets = outcome.effective_tickets

        rows = self.settlements(lobby.id)
        for row in rows:
            if row.user_id not in active_ids or row.status in {"PAID", "KICKED"}:
                continue
            final = allocation.final_shares.get(row.user_id, 0)
            row.required_tickets = final
            if final <= 0:
                row.status = "WAIVED"
            elif row.status == "WAIVED":
                row.status = "PENDING"
            row.updated_at = moment

        self.session.flush()
        self._sync_share_holds(lobby, moment, reason=reason)
        self._emit_share_event(
            "share_recalculated",
            lobby,
            moment,
            total_tickets=total,
            final_shares={
                str(user_id): amount for user_id, amount in allocation.final_shares.items()
            },
            reason=reason,
        )
        return allocation

    def _sync_share_holds(
        self,
        lobby: ClosedLobby,
        moment: datetime,
        *,
        reason: str,
    ) -> None:
        """Ajusta os holds das ofertas ao que cada patrocinador deve pagar.

        O total reservado por pessoa é limitado à cota final. Como o hold é uma
        reserva adicional (a cota base só é verificada), liberar e reservar de
        novo com uma referência nova mantém o vínculo de cada oferta sem
        escrever por cima de um hold já consumido/liberado.
        """

        rows = {row.user_id: row for row in self.settlements(lobby.id)}
        active = [offer for offer in self.share_offers(lobby.id) if offer.status == "ACTIVE"]
        by_user: dict[uuid.UUID, list[ClosedLobbyShareOffer]] = {}
        for offer in active:
            by_user.setdefault(offer.user_id, []).append(offer)

        for user_id, offers in by_user.items():
            row = rows.get(user_id)
            if row is None or row.status == "PAID":
                quota = 0
            else:
                # A cota persistida é a fonte do valor devido; em recálculo
                # normal ela coincide com a alocação pura.
                quota = row.required_tickets
            targets: dict[uuid.UUID, int] = {}
            remaining = max(0, quota)
            for offer in offers:
                target = min(offer.effective_tickets, remaining)
                remaining -= target
                targets[offer.id] = target
            if all(
                offer.held_tickets == targets[offer.id]
                and (targets[offer.id] == 0 or offer.hold_ref_id is not None)
                for offer in offers
            ):
                continue

            for offer in offers:
                self._release_share_hold(offer, moment, reason=reason)
            for offer in offers:
                target = targets[offer.id]
                if target <= 0:
                    continue
                available = ticket_balance(self.session, user_id, now=moment)
                target = min(target, available)
                if target <= 0:
                    continue
                ref_id = uuid.uuid4()
                hold_tickets(
                    self.session,
                    user_id,
                    target,
                    ref_type=SHARE_HOLD_REF_TYPE,
                    ref_id=ref_id,
                )
                offer.hold_ref_id = ref_id
                offer.held_tickets = target
        self.session.flush()

    def _release_share_hold(
        self,
        offer: ClosedLobbyShareOffer,
        moment: datetime,
        *,
        reason: str,
    ) -> int:
        released = 0
        if offer.hold_ref_id is not None:
            released = release_ticket_holds(
                self.session,
                ref_type=SHARE_HOLD_REF_TYPE,
                ref_id=offer.hold_ref_id,
            )
            offer.hold_ref_id = None
        offer.held_tickets = 0
        if released > 0:
            self._emit_share_event(
                "share_hold.released",
                None,
                moment,
                offer=offer,
                tickets=released,
                reason=reason,
            )
        return released

    def _release_user_share_holds(
        self,
        lobby: ClosedLobby,
        user_id: uuid.UUID,
        moment: datetime,
        *,
        reason: str,
    ) -> None:
        for offer in self.share_offers(lobby.id):
            if offer.user_id == user_id and (
                offer.held_tickets > 0 or offer.hold_ref_id is not None
            ):
                self._release_share_hold(offer, moment, reason=reason)

    def _void_share_offers_for_user(
        self,
        lobby: ClosedLobby,
        user_id: uuid.UUID,
        moment: datetime,
        *,
        reason: str,
    ) -> None:
        for offer in self.share_offers(lobby.id):
            if offer.user_id != user_id:
                continue
            self._release_share_hold(offer, moment, reason=reason)
            if offer.status == "ACTIVE":
                offer.status = "VOIDED"
                offer.voided_at = moment
                self._emit_share_event(
                    "share_offer.voided",
                    lobby,
                    moment,
                    offer=offer,
                    reason=reason,
                )

    def _void_all_share_offers(
        self,
        lobby: ClosedLobby,
        moment: datetime,
        *,
        reason: str,
    ) -> None:
        for offer in self.share_offers(lobby.id):
            self._release_share_hold(offer, moment, reason=reason)
            if offer.status == "ACTIVE":
                offer.status = "VOIDED"
                offer.voided_at = moment
                self._emit_share_event(
                    "share_offer.voided",
                    lobby,
                    moment,
                    offer=offer,
                    reason=reason,
                )

    def _emit_share_event(
        self,
        event_type: str,
        lobby: ClosedLobby | None,
        moment: datetime,
        *,
        offer: ClosedLobbyShareOffer | None = None,
        **payload: object,
    ) -> None:
        """Enfileira evento append-only na mesma transação (outbox existente)."""

        data: dict[str, object] = {
            "occurred_at": moment.isoformat(),
            **payload,
        }
        if lobby is not None:
            data["lobby_id"] = str(lobby.id)
        if offer is not None:
            data.update(
                {
                    "lobby_id": str(offer.lobby_id),
                    "offer_id": str(offer.id),
                    "user_id": str(offer.user_id),
                    "requested_percent": offer.requested_percent,
                    "effective_percent": offer.effective_percent,
                    "effective_tickets": offer.effective_tickets,
                }
            )
        OutboxService(self.session).enqueue(
            event_type=event_type,
            aggregate_type="closed_lobby",
            aggregate_id=offer.lobby_id
            if offer is not None
            else (lobby.id if lobby is not None else None),
            payload=data,
            now=moment,
        )

    def _initialize_settlements(
        self,
        lobby: ClosedLobby,
        booking: Booking,
        participants: list[ClosedLobbyParticipant],
        moment: datetime,
    ) -> None:
        """Congela o total da quadra e cria a parte de cada participante."""

        total = (booking.tickets_per_seat or 0) * booking.seats
        shares = split_settlement_tickets(
            total,
            lobby.payment_split,
            lobby.owner_id,
            [item.user_id for item in participants],
        )
        lobby.payment_deadline = moment + timedelta(minutes=SETTLEMENT_PAYMENT_WINDOW_MINUTES)
        notifications = NotificationService(self.session)
        for participant in participants:
            required = shares[participant.user_id]
            status = "WAIVED" if required <= 0 else "PENDING"
            self.session.add(
                ClosedLobbySettlement(
                    lobby_id=lobby.id,
                    user_id=participant.user_id,
                    required_tickets=required,
                    paid_tickets=0,
                    status=status,
                )
            )
            if status == "WAIVED":
                continue
            _notification, _created = notifications.create(
                user_id=participant.user_id,
                kind="closed_lobby_payment_required",
                title="Pagamento da quadra",
                body=(
                    f"Sua parte na quadra é de {required} ticket(s). "
                    f"Prazo: {lobby.payment_deadline.isoformat()}."
                ),
                idempotency_key=(f"closed_lobby_payment_required:{lobby.id}:{participant.user_id}"),
                data={
                    "lobby_id": str(lobby.id),
                    "required_tickets": required,
                    "payment_deadline": lobby.payment_deadline.isoformat(),
                    "payment_split": lobby.payment_split,
                },
                now=moment,
            )
        self.session.flush()
        if not any(shares.values()):
            # Defensivo: quadra privada sem tickets não deveria existir, mas a
            # reserva não pode ficar presa em PAYMENT_PENDING.
            self._confirm_lobby_if_booking_confirmed(lobby, moment)

    def settle(
        self,
        lobby_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobby:
        """Participante paga a própria parte com tickets, uma única vez.

        O saldo é lido e debitado no servidor; sem saldo suficiente a operação
        falha com ``required``/``available``/``missing`` e nada é consumido.
        Repetir depois de ``PAID`` devolve o estado sem novo débito. Quando
        todas as partes estão quitadas, a reserva confirma pela transição
        existente e o lobby passa a ``CONFIRMED``.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        self._require_member(lobby_id, user_id)
        if lobby.booking_id is None:
            raise SettlementNotFound
        settlement = self._settlement_row(lobby_id, user_id, lock=True)
        if settlement is None:
            raise SettlementNotFound
        if settlement.status in {"PAID", "WAIVED"}:
            return lobby
        if settlement.status == "KICKED":
            raise SettlementNotPending
        if lobby.status != "COURT_PENDING":
            raise SettlementNotAvailable

        # O extra da oferta estava reservado; no settle ele é aplicado à cota
        # final (o hold do settlement passa a cobrir o valor inteiro).
        self._release_user_share_holds(lobby, user_id, moment, reason="settled")

        required = settlement.required_tickets
        if required <= 0:
            settlement.status = "WAIVED"
            BookingService(self.session).waive_closed_lobby_share(lobby.booking_id, user_id)
            self.session.flush()
            self._confirm_lobby_if_booking_confirmed(lobby, moment)
            return lobby

        available = ticket_balance(self.session, user_id, now=moment)
        if available < required:
            raise InsufficientTickets(required=required, available=available)

        try:
            BookingService(self.session).settle_closed_lobby_share(
                user_id,
                lobby.booking_id,
                tickets=required,
                settlement_id=settlement.id,
            )
        except BookingConflict as exc:
            fresh = ticket_balance(self.session, user_id, now=moment)
            if exc.code == "insufficient_tickets":
                raise InsufficientTickets(required=required, available=fresh) from None
            raise SettlementBookingConflict(exc.code) from None
        except BookingError:
            raise SettlementNotAvailable from None
        settlement.paid_tickets = required
        settlement.status = "PAID"
        settlement.paid_at = moment
        self.session.flush()
        self._confirm_lobby_if_booking_confirmed(lobby, moment)
        return lobby

    def _confirm_lobby_if_booking_confirmed(
        self,
        lobby: ClosedLobby,
        moment: datetime,
    ) -> bool:
        """Confirma a reserva quando 100% das partes estão pagas.

        Só neste ponto os holds de tickets viram consumo. Enquanto faltar uma
        parte, ninguém perde ticket e o lobby continua ``COURT_PENDING``.
        """

        if lobby.booking_id is None or lobby.status == "CONFIRMED":
            if lobby.status == "CONFIRMED":
                self._ensure_match_for_closed_lobby(lobby, moment)
            return lobby.status == "CONFIRMED"
        rows = self.settlements(lobby.id)
        active_rows = [row for row in rows if row.status != "KICKED"]
        if not active_rows or any(row.status not in {"PAID", "WAIVED"} for row in active_rows):
            return False
        # Uma redistribuição sem parte pendente para absorver a sobra deixa o
        # total descoberto. Nesse caso a reserva não pode confirmar: o lobby
        # permanece COURT_PENDING e o contrato mostra total pago menor.
        total = self._frozen_ticket_total(lobby)
        covered = sum(row.required_tickets for row in active_rows)
        if covered < total:
            return False
        bookings = BookingService(self.session)
        share_offers = self.share_offers(lobby.id)
        allocation = self.share_allocation(lobby) if share_offers else None
        for row in active_rows:
            if row.status == "WAIVED":
                bookings.waive_closed_lobby_share(lobby.booking_id, row.user_id)
                continue
            if row.required_tickets <= 0:
                continue
            consumed = consume_ticket_holds(
                self.session,
                row.user_id,
                hold_ref_type="closed_lobby_settlement",
                hold_ref_id=row.id,
                ref_type="booking",
                ref_id=lobby.booking_id,
            )
            if consumed != row.required_tickets:
                raise SettlementNotAvailable
            bookings.mark_closed_lobby_consumed(
                lobby.booking_id,
                row.user_id,
                tickets=consumed,
            )
            is_sponsor = any(
                offer.user_id == row.user_id and offer.status == "ACTIVE" for offer in share_offers
            )
            if allocation is not None and is_sponsor:
                self._emit_share_event(
                    "share_consumed",
                    lobby,
                    moment,
                    tickets=consumed,
                    user_id=str(row.user_id),
                    sponsor_percent=allocation.sponsor_percent(row.user_id),
                    reason="settled",
                )
        booking = bookings.confirm_if_all_paid(
            lobby.booking_id,
            now=moment,
        )
        if booking.status == "CONFIRMED":
            lobby.status = "CONFIRMED"
            consume_for_lobby(self.session, lobby.id, now=moment)
            self._ensure_match_for_closed_lobby(lobby, moment)
            return True
        return False

    def _ensure_match_for_closed_lobby(
        self,
        lobby: ClosedLobby,
        moment: datetime,
    ) -> None:
        """Cria uma única partida casual para o lobby fechado confirmado.

        O lobby fechado sempre foi ``CONFIRMED`` sem ``Match``; a partida
        entra no histórico e habilita check-in/resultado/honra. A criação é
        idempotente por ``closed_lobby_id`` e não toca em MMR/OP.
        """

        create_match_for_closed_lobby(
            self.session,
            lobby,
            self.participants(lobby.id),
            now=moment,
        )

    def _release_settlement_holds(self, lobby_id: uuid.UUID) -> None:
        """Devolve holds de todas as partes, sem tocar consumo já efetivado."""

        for row in self.settlements(lobby_id):
            release_ticket_holds(
                self.session,
                ref_type="closed_lobby_settlement",
                ref_id=row.id,
            )

    def _frozen_ticket_total(self, lobby: ClosedLobby) -> int:
        """Total de tickets congelado na reserva da quadra privada."""

        if lobby.booking_id is None:
            return 0
        booking = self.session.get(Booking, lobby.booking_id)
        if booking is None or booking.tickets_per_seat is None:
            return 0
        return booking.tickets_per_seat * booking.seats

    def kick_participant(
        self,
        lobby_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        target_user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> ClosedLobby:
        """Dono remove quem não pagou e redivide o total entre os ativos.

        Só um rateio ``PENDING`` pode ser expulso; quem já pagou não é alvo.
        A vaga é desativada na reserva e o total de tickets continua o mesmo da
        quadra. As partes já pagas são preservadas e o restante é redistribuído
        entre as partes ainda pendentes. Menos de dois jogadores cancela o
        lobby e a reserva, devolvendo os tickets já consumidos.
        """

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != actor_user_id:
            raise NotOwner
        if lobby.status == "CANCELLED":
            raise LobbyCancelled
        if lobby.status != "COURT_PENDING":
            raise SettlementNotAvailable
        if target_user_id == lobby.owner_id:
            raise CannotKickOwner
        settlement = self._settlement_row(lobby_id, target_user_id, lock=True)
        if settlement is None:
            raise KickTargetNotFound
        if settlement.status != "PENDING":
            raise SettlementNotPending

        participant = self.session.scalars(
            select(ClosedLobbyParticipant).where(
                ClosedLobbyParticipant.lobby_id == lobby_id,
                ClosedLobbyParticipant.user_id == target_user_id,
            )
        ).first()
        if participant is None:
            raise KickTargetNotFound

        total = sum(
            row.required_tickets for row in self.settlements(lobby_id) if row.status != "KICKED"
        )
        self._void_share_offers_for_user(
            lobby,
            target_user_id,
            moment,
            reason="kick",
        )
        self.session.delete(participant)
        settlement.status = "KICKED"
        settlement.updated_at = moment
        if lobby.booking_id is not None:
            BookingService(self.session).unseat_closed_lobby_participant(
                lobby.booking_id,
                target_user_id,
                now=moment,
            )
        self.session.flush()

        remaining = self.participants(lobby_id)
        if len(remaining) < MIN_CLOSED_LOBBY_PLAYERS:
            lobby.status = "CANCELLED"
            lobby.cancelled_at = moment
            self._release_settlement_holds(lobby.id)
            self._void_all_share_offers(lobby, moment, reason="cancelled")
            if lobby.booking_id is not None:
                BookingService(self.session).cancel_by_system(
                    lobby.booking_id,
                    reason="closed_lobby_not_enough_players",
                    now=moment,
                )
            self._emit_queue_match_invalidated(
                lobby, moment, reason="closed_lobby_not_enough_players"
            )
            self.session.flush()
            return lobby

        active_offers = [offer for offer in self.share_offers(lobby.id) if offer.status == "ACTIVE"]
        has_paid = any(row.status == "PAID" for row in self.settlements(lobby.id))
        if active_offers and not has_paid:
            # §2.5: o substituto/novo bolo entra com a cota base e as ofertas
            # ativas são reaplicadas sobre a composição restante.
            self._recalculate_share_offers(lobby, moment, reason="kick")
        else:
            self._redistribute_settlements(lobby, total, moment)
            if active_offers:
                # Já existe parte paga: preservar o valor pago impede uma
                # reaplicação limpa; mantemos o rateio 2B2 e só reconciliamos
                # os holds com as cotas correntes.
                self._sync_share_holds(lobby, moment, reason="kick")
        self.session.flush()
        self._confirm_lobby_if_booking_confirmed(lobby, moment)
        self.session.flush()
        return lobby

    def _redistribute_settlements(
        self,
        lobby: ClosedLobby,
        total_tickets: int,
        moment: datetime,
    ) -> None:
        """Redivide o total entre os ativos sem cobrar duas vezes quem pagou.

        As partes já quitadas são preservadas; a sobra é distribuída entre as
        partes ainda ``PENDING``. Quando não resta nenhuma parte pendente para
        absorver a sobra, o valor continua com o criador se ele ainda estiver
        pendente. Reabrir quem pagou exigiria cobrança parcial e fica fora do
        escopo desta fase (ADR 0081 §6, pendência 2).
        """

        active_ids = {item.user_id for item in self.participants(lobby.id)}
        rows = [row for row in self.settlements(lobby.id) if row.user_id in active_ids]
        pending = [row for row in rows if row.status == "PENDING"]
        if not rows or not pending:
            return

        if lobby.payment_split == "OWNER_100":
            owner_row = next((row for row in rows if row.user_id == lobby.owner_id), None)
            if owner_row is not None and owner_row.status == "PENDING":
                owner_row.required_tickets = total_tickets
            for row in pending:
                if row.user_id != lobby.owner_id:
                    row.required_tickets = 0
        elif lobby.payment_split == "OWNER_50":
            owner_row = next(
                (row for row in rows if row.user_id == lobby.owner_id),
                None,
            )
            if owner_row is not None and owner_row.status == "PENDING":
                owner_share = (total_tickets + 1) // 2
                owner_row.required_tickets = owner_share
            elif owner_row is not None:
                owner_share = owner_row.paid_tickets
            else:
                owner_share = (total_tickets + 1) // 2
            others = [row for row in rows if row.user_id != lobby.owner_id]
            others_paid = sum(
                row.paid_tickets for row in others if row.status in {"PAID", "WAIVED"}
            )
            others_pending = [row for row in others if row.status == "PENDING"]
            rest = max(0, total_tickets - owner_share - others_paid)
            self._spread_required(rest, others_pending, lobby.owner_id)
            if rest > 0 and not others_pending and owner_row is not None:
                if owner_row.status == "PENDING":
                    owner_row.required_tickets += rest
        else:
            locked = sum(row.paid_tickets for row in rows if row.status in {"PAID", "WAIVED"})
            remaining = max(0, total_tickets - locked)
            self._spread_required(remaining, pending, lobby.owner_id)
            if remaining > 0 and not pending:
                owner_row = next(
                    (row for row in rows if row.user_id == lobby.owner_id),
                    None,
                )
                if owner_row is not None and owner_row.status == "PENDING":
                    owner_row.required_tickets += remaining

        for row in pending:
            row.updated_at = moment
            if row.required_tickets <= 0:
                row.status = "WAIVED"

    @staticmethod
    def _spread_required(
        total: int,
        rows: list[ClosedLobbySettlement],
        owner_id: uuid.UUID,
    ) -> None:
        """Distribui ``total`` igualmente; a sobra vai para o criador."""

        if not rows:
            return
        base, remainder = divmod(max(0, total), len(rows))
        for row in rows:
            row.required_tickets = base
        target = next((row for row in rows if row.user_id == owner_id), rows[0])
        target.required_tickets += remainder
