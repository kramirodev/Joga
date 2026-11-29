"""Regras do lobby fechado (ADR 0081, Fase 1).

Invariantes desta fase:

- criar exige o entitlement ``private_lobby`` vigente (passe de temporada);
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
- não há rating, resultado nem MMR neste fluxo.

Não existe hook de missão diária no backend atual. A mutação é isolada em
``join``/``create`` para que a fase de missões possa reagir sem remodelar o
domínio; nenhum evento é inventado agora.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from app.modules.catalog_v2.entitlements import PRIVATE_LOBBY_ENTITLEMENT, has_entitlement
from app.modules.closed_lobbies.models import (
    MIN_CLOSED_LOBBY_PLAYERS,
    ClosedLobby,
    ClosedLobbyParticipant,
)
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.pricing.service import (
    BandTicketsNotConfigured,
    list_active_bands,
    tickets_for,
)
from app.modules.profile.models import SportFormat, UserSportProfile
from app.modules.tickets.service import paid_tickets_available, usable_non_paid_tickets

MAX_DURATION_MINUTES = 240


class ClosedLobbyError(Exception):
    """Erro de regra do lobby fechado."""


class EntitlementRequired(ClosedLobbyError):
    """O jogador não tem passe de temporada vigente com ``private_lobby``."""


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
    """Lobby já confirmado com a quadra não é cancelado por esta rota."""


class TicketRuleUnavailable(ClosedLobbyError):
    """Nenhuma faixa ativa tem regra de tickets para o tamanho do time."""


class InsufficientTickets(ClosedLobbyError):
    """Saldo insuficiente para a partida mais barata do formato."""

    def __init__(self, *, required: int, available: int) -> None:
        super().__init__("insufficient_tickets")
        self.required = required
        self.available = available
        self.missing = max(0, required - available)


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
        now: datetime | None = None,
    ) -> ClosedLobby:
        moment = ensure_utc(now or utcnow())
        if not has_entitlement(
            self.session,
            owner_id,
            PRIVATE_LOBBY_ENTITLEMENT,
            now=moment,
        ):
            raise EntitlementRequired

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
            level=chosen_level,
            scheduled_start_at=start,
            scheduled_end_at=start + timedelta(minutes=duration),
            duration_minutes=duration,
            min_players=MIN_CLOSED_LOBBY_PLAYERS,
            max_players=sport_format.total_participants,
        )
        self.session.add(lobby)
        self.session.flush()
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
        """Entra sem consumir tickets; recusa cheio, cancelado e duplicado."""

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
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
        """Somente o dono cancela; repetir o cancelamento devolve o estado."""

        moment = ensure_utc(now or utcnow())
        lobby = self._lock(lobby_id)
        if lobby.owner_id != user_id:
            raise NotOwner
        if lobby.status == "CANCELLED":
            return lobby
        if lobby.status == "CONFIRMED":
            raise CannotCancelConfirmed

        lobby.status = "CANCELLED"
        lobby.cancelled_at = moment
        self.session.flush()
        return lobby
