"""Casos de uso de reservas, bloqueios e temporizadores (Fase 13A)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.environments import is_demo, is_local
from app.modules.bookings.models import (
    TERMINAL_BOOKING_STATUSES,
    Booking,
    BookingEvent,
    BookingHold,
    BookingParticipant,
    BookingPayment,
    BookingSubstitution,
    BookingTimer,
)
from app.modules.closed_lobbies.models import ClosedLobby
from app.modules.identity.audit import record_audit
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import User
from app.modules.matchmaking.models import Lobby, LobbyParticipant
from app.modules.matchmaking.policy import haversine_km
from app.modules.notifications.service import NotificationService
from app.modules.organizations.models import (
    Organization,
    OrganizationMembership,
    OrganizationVenue,
)
from app.modules.organizations.permissions import Capability
from app.modules.organizations.service import (
    Forbidden,
    OrganizationNotFound,
    OrganizationService,
    payout_ready,
)
from app.modules.payments.money import compute_fee_cents
from app.modules.pricing.models import PricingBand
from app.modules.pricing.service import (
    STANDARD_TEAM_SIZES,
    TICKET_CALIBRATION_CENTS,
    contingency_tickets,
    resolve_band,
    tickets_for,
)
from app.modules.pricing.service import PricingBandError as PricingError
from app.modules.profile.models import SportFormat
from app.modules.ratings.trust import TrustService
from app.modules.season.service import (
    SeasonNotFound,
    active_season,
    award_match_xp,
    award_new_venue_xp,
    record_mission,
    week_start,
)
from app.modules.tickets.service import (
    InsufficientTickets,
    consume,
    consume_paid_tickets,
    hold_tickets,
    non_paid_tickets_available,
    paid_tickets_available,
    player_credit_cents,
    refund,
)
from app.modules.venue_trust.scoring import (
    T2_SLA_BREACH,
    VENUE_CANCEL_AFTER_CONFIRMATION,
    VENUE_DECLINE,
)
from app.modules.venue_trust.service import VenueTrustService
from app.modules.venues.business_hours import business_deadline
from app.modules.venues.models import (
    VenueAvailability,
    VenueBlackout,
    VenueBusinessHour,
    VenueClosure,
    VenueSpace,
    VenueSport,
)

SPACE_BLOCKING_STATUSES = frozenset(
    {"HOLD_CONFIRMED", "PAYMENT_PENDING", "SUBSTITUTING", "CONFIRMED"}
)


class BookingError(Exception):
    """Erro base do domínio de reservas."""


class BookingNotFound(BookingError):
    """Reserva inexistente ou fora do acesso do ator."""


class BookingForbidden(BookingError):
    """Ator sem autorização para a operação."""


class BookingInvalid(BookingError):
    """Dados ou janela inválidos."""


class BookingConflict(BookingError):
    """Conflito de estado, espaço ou concorrência."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class BookingTransitionError(BookingError):
    """Transição não permitida pela máquina de estados."""


@dataclass(frozen=True)
class BookingBundle:
    """Reserva com participantes, timers, hold, pagamentos e contexto de vitrine."""

    booking: Booking
    participants: list[BookingParticipant]
    timers: list[BookingTimer]
    hold: BookingHold | None
    payments: list[BookingPayment]
    organization_venue_name: str | None = None
    venue_space_name: str | None = None
    format_id: uuid.UUID | None = None
    format_name: str | None = None
    band_code: str | None = None
    band_label: str | None = None
    tickets_per_seat: int | None = None
    timezone: str | None = None


@dataclass(frozen=True)
class CourtCandidate:
    """Espaço disponível para a categoria vencedora de um lobby fechado.

    ``price_cents`` é o preço do espaço na janela; ``tickets_per_seat`` é a
    tabela 2D congelada na listagem. ``distance_km`` é nulo quando não há origem
    conhecida, caso do lobby fechado nesta fase.
    """

    venue: OrganizationVenue
    space: VenueSpace
    price_cents: int
    band_id: uuid.UUID | None
    band_code: str | None
    tickets_per_seat: int | None
    distance_km: float | None
    is_public: bool


@dataclass(frozen=True)
class BookingPage:
    """Página de reservas com o total anterior à paginação."""

    bundles: list[BookingBundle]
    total: int


class BookingService:
    """Reservas multi-tenant com temporizadores controlados pelo backend."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.organizations = OrganizationService(session)

    # -- criação ---------------------------------------------------------

    def create(
        self,
        actor_user_id: uuid.UUID,
        *,
        lobby_id: uuid.UUID,
        organization_venue_id: uuid.UUID,
        venue_space_id: uuid.UUID,
        starts_at: datetime,
        ends_at: datetime,
    ) -> BookingBundle:
        existing = self.session.scalar(select(Booking).where(Booking.lobby_id == lobby_id))
        if existing is not None:
            self._require_access(actor_user_id, existing)
            return self._bundle(existing)

        lobby = self.session.get(Lobby, lobby_id)
        if lobby is None:
            raise BookingNotFound
        if lobby.status != "scheduled":
            raise BookingInvalid
        lobby_participants = list(
            self.session.scalars(
                select(LobbyParticipant)
                .where(LobbyParticipant.lobby_id == lobby.id)
                .order_by(LobbyParticipant.team, LobbyParticipant.created_at, LobbyParticipant.id)
            ).all()
        )
        if not any(item.user_id == actor_user_id for item in lobby_participants):
            raise BookingForbidden
        if not lobby_participants:
            raise BookingInvalid

        venue = self.session.get(OrganizationVenue, organization_venue_id)
        if venue is None or venue.status != "active":
            raise BookingInvalid
        organization = self.session.get(Organization, venue.organization_id)
        if organization is None or organization.status != "active":
            raise BookingInvalid
        if not payout_ready(organization):
            raise BookingConflict("payout_not_ready")
        space = self.session.scalar(
            select(VenueSpace).where(
                VenueSpace.id == venue_space_id,
                VenueSpace.organization_venue_id == venue.id,
                VenueSpace.status == "active",
            )
        )
        if space is None:
            raise BookingInvalid

        format_ = self.session.get(SportFormat, lobby.format_id)
        if format_ is None or format_.total_participants <= 0:
            raise BookingInvalid
        seats = format_.total_participants
        if len(lobby_participants) != seats:
            raise BookingInvalid

        self._validate_timezone_window(starts_at, ends_at)
        price_cents = self._validate_space_window(venue, space, starts_at, ends_at, check_hold=True)

        now = utcnow()
        settings = get_settings()
        t1 = timedelta(minutes=settings.booking_t1_minutes)
        t2_reserve = timedelta(minutes=settings.booking_t2_max_minutes)
        t3 = timedelta(minutes=settings.booking_t3_minutes)
        buffer = timedelta(minutes=settings.booking_payment_buffer_minutes)
        if now + t1 + t2_reserve + t3 + buffer >= starts_at:
            raise BookingConflict("insufficient_lead_time")

        fee_cents = compute_fee_cents(
            price_cents,
            settings.fee_percent_bps,
            settings.fee_min_cents,
        )
        booking = Booking(
            lobby_id=lobby.id,
            organization_id=venue.organization_id,
            organization_venue_id=venue.id,
            venue_space_id=space.id,
            created_by=actor_user_id,
            status="PARTICIPANT_CONFIRMATION",
            starts_at=starts_at,
            ends_at=ends_at,
            price_cents=price_cents,
            venue_price_cents=price_cents,
            fee_cents=fee_cents,
            fee_percent_applied=settings.fee_percent_bps,
            total_cents=price_cents + fee_cents,
            pricing_version="adr0049_v1",
            seats=seats,
            policy_version="v1",
            cancellation_policy="full_refund_until_confirmed",
        )
        availability = self._availability_for(booking, venue, space)
        booking.band_id = availability.band_id
        if availability.band_id is not None:
            if format_.team_size in STANDARD_TEAM_SIZES:
                try:
                    booking.tickets_per_seat = tickets_for(
                        self.session, availability.band_id, format_.team_size
                    )
                except PricingError as exc:
                    raise BookingConflict("tickets_not_configured") from exc
            else:
                booking.tickets_per_seat = contingency_tickets(price_cents + fee_cents, seats)
        try:
            with self.session.begin_nested():
                self.session.add(booking)
                self.session.flush()
        except IntegrityError as exc:
            existing = self.session.scalar(select(Booking).where(Booking.lobby_id == lobby_id))
            if existing is not None:
                return self._bundle(existing)
            raise BookingConflict("booking_conflict") from exc

        space_charges = _split_price(price_cents, seats)
        fee_charges = _split_price(fee_cents, seats)
        for seat, lobby_participant in enumerate(lobby_participants, start=1):
            space_charge = space_charges[seat - 1]
            fee_charge = fee_charges[seat - 1]
            self.session.add(
                BookingParticipant(
                    booking_id=booking.id,
                    user_id=lobby_participant.user_id,
                    seat=seat,
                    contribution_cents=space_charge + fee_charge,
                    space_charge_cents=space_charge,
                    fee_charge_cents=fee_charge,
                )
            )
        self.session.add(
            BookingTimer(
                booking_id=booking.id,
                timer_type="T1",
                status="RUNNING",
                started_at=now,
                deadline_at=min(now + t1, starts_at - t2_reserve - t3 - buffer),
            )
        )
        self._event(
            booking,
            actor_user_id,
            "booking.created",
            None,
            booking.status,
            details={"seats": seats, "price_cents": price_cents},
        )
        self._audit(actor_user_id, booking, "booking.created", {"seats": seats})
        self.session.flush()
        return self._bundle(booking)

    # -- T1 -----------------------------------------------------------------

    def confirm_participation(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
        *,
        decision: str,
    ) -> BookingBundle:
        booking = self._lock_booking(booking_id)
        # A confirmação é ação do jogador da vaga: a autorização vem antes de
        # qualquer leitura de estado, para não revelar reserva e status a quem
        # não é participante ativo (mesmo 404 do GET).
        participant = self._active_participant(booking.id, actor_user_id)
        if participant is None:
            raise BookingNotFound
        if decision not in {"CONFIRM", "DECLINE"}:
            raise BookingInvalid
        if participant.confirmed_at is not None and decision == "CONFIRM":
            return self._bundle(booking)
        if participant.declined_at is not None and decision == "DECLINE":
            return self._bundle(booking)
        self._ensure_timer_open(booking.id, "T1")
        if booking.status != "PARTICIPANT_CONFIRMATION":
            raise BookingTransitionError

        now = utcnow()
        if decision == "CONFIRM":
            participant.confirmed_at = now
            self._event(
                booking, actor_user_id, "participant.confirmed", booking.status, booking.status
            )
        else:
            participant.declined_at = now
            participant.active = False
            TrustService(self.session).apply_event(
                actor_user_id,
                "cancel_before_payment",
                details={"booking_id": str(booking.id), "seat": participant.seat},
                now=now,
            )
            self._event(
                booking, actor_user_id, "participant.declined", booking.status, booking.status
            )

        active = self._active_participants(booking.id)
        if len(active) == booking.seats and all(item.confirmed_at is not None for item in active):
            self._start_t2(booking, actor_user_id)
        self._audit(
            actor_user_id, booking, "booking.participant_confirmation", {"decision": decision}
        )
        self.session.flush()
        return self._bundle(booking)

    # -- substituição -------------------------------------------------------

    def substitute(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
        *,
        replace_user_id: uuid.UUID,
        new_user_id: uuid.UUID,
    ) -> BookingBundle:
        booking = self._lock_booking(booking_id)
        self._require_creator_or_org(actor_user_id, booking)
        if booking.status not in {"PARTICIPANT_CONFIRMATION", "PAYMENT_PENDING", "SUBSTITUTING"}:
            raise BookingTransitionError
        if replace_user_id == new_user_id:
            raise BookingInvalid
        if booking.status == "PARTICIPANT_CONFIRMATION":
            self._ensure_timer_open(booking.id, "T1")
        else:
            self._ensure_timer_open(booking.id, "T3")

        duplicate = self.session.scalar(
            select(BookingParticipant).where(
                BookingParticipant.booking_id == booking.id,
                BookingParticipant.user_id == new_user_id,
                BookingParticipant.active.is_(True),
            )
        )
        if duplicate is not None:
            raise BookingConflict("participant_already_in_booking")
        new_user = self.session.get(User, new_user_id)
        if new_user is None or new_user.status != "active":
            raise BookingInvalid

        outgoing = self.session.scalar(
            select(BookingParticipant).where(
                BookingParticipant.booking_id == booking.id,
                BookingParticipant.user_id == replace_user_id,
                BookingParticipant.active.is_(True),
            )
        )
        if outgoing is None:
            outgoing = self.session.scalar(
                select(BookingParticipant).where(
                    BookingParticipant.booking_id == booking.id,
                    BookingParticipant.user_id == replace_user_id,
                )
            )
        if outgoing is None:
            raise BookingInvalid

        now = utcnow()
        seat = outgoing.seat
        contribution = outgoing.contribution_cents
        outgoing.active = False
        outgoing.replaced_by_user_id = new_user_id
        outgoing.replaced_at = now

        new_participant = BookingParticipant(
            booking_id=booking.id,
            user_id=new_user_id,
            seat=seat,
            contribution_cents=contribution,
            space_charge_cents=outgoing.space_charge_cents,
            fee_charge_cents=outgoing.fee_charge_cents,
        )
        self.session.add(new_participant)
        self.session.flush()

        if booking.status in {"PAYMENT_PENDING", "SUBSTITUTING"}:
            previous = booking.status
            booking.status = "SUBSTITUTING"
            self._event(booking, actor_user_id, "booking.substituting", previous, booking.status)
            booking.payment_version += 1
            self.session.add(
                BookingPayment(
                    booking_id=booking.id,
                    participant_id=new_participant.id,
                    version=booking.payment_version,
                    amount_cents=contribution,
                    status="PENDING",
                )
            )
            booking.status = "PAYMENT_PENDING"
            self._event(
                booking,
                actor_user_id,
                "booking.substitution_applied",
                "SUBSTITUTING",
                "PAYMENT_PENDING",
                details={"seat": seat},
            )
        else:
            self._event(
                booking,
                actor_user_id,
                "participant.replaced",
                booking.status,
                booking.status,
                details={"seat": seat},
            )
            active = self._active_participants(booking.id)
            if len(active) == booking.seats and all(
                item.confirmed_at is not None for item in active
            ):
                self._start_t2(booking, actor_user_id)

        self._audit(
            actor_user_id,
            booking,
            "booking.participant_substituted",
            {"seat": seat, "outgoing": str(replace_user_id), "incoming": str(new_user_id)},
        )
        self.session.flush()
        return self._bundle(booking)

    # -- T2 -----------------------------------------------------------------

    def accept(self, actor_user_id: uuid.UUID, booking_id: uuid.UUID) -> BookingBundle:
        booking = self._lock_booking(booking_id)
        self.organizations.require_capability(
            actor_user_id, booking.organization_id, Capability.BOOKINGS_MANAGE
        )
        if booking.status in {"HOLD_CONFIRMED", "PAYMENT_PENDING", "CONFIRMED"}:
            return self._bundle(booking)
        self._ensure_timer_open(booking.id, "T2")
        if booking.status != "REQUESTED":
            raise BookingTransitionError

        venue = self.session.get(OrganizationVenue, booking.organization_venue_id)
        space = self.session.scalar(
            select(VenueSpace).where(VenueSpace.id == booking.venue_space_id).with_for_update()
        )
        if venue is None or space is None:
            raise BookingInvalid
        self._validate_space_window(
            venue,
            space,
            booking.starts_at,
            booking.ends_at,
            check_hold=True,
            exclude_booking_id=booking.id,
        )

        now = utcnow()
        settings = get_settings()
        t3 = timedelta(minutes=settings.booking_t3_minutes)
        buffer = timedelta(minutes=settings.booking_payment_buffer_minutes)
        # T2 fora do SLA (ADR 0090 §2.5): a quadra aceitou depois do prazo de
        # resposta. A recusa tardia é contada como recusa, o fato mais específico.
        if booking.response_due_at is not None and now > ensure_utc(booking.response_due_at):
            VenueTrustService(self.session).record_booking_event(
                booking, T2_SLA_BREACH, occurred_at=now
            )
        booking.status = "HOLD_CONFIRMED"
        booking.accepted_at = now
        booking.hold_confirmed_at = now
        booking.hold_expires_at = now + t3
        booking.payment_due_at = now + t3 - buffer
        self._finish_timer(booking.id, "T2", "COMPLETED", now)
        self.session.add(
            BookingHold(
                booking_id=booking.id,
                venue_space_id=booking.venue_space_id,
                starts_at=booking.starts_at,
                ends_at=booking.ends_at,
                status="ACTIVE",
                confirmed_by=actor_user_id,
            )
        )
        self.session.add(
            BookingTimer(
                booking_id=booking.id,
                timer_type="T3",
                status="RUNNING",
                started_at=now,
                deadline_at=booking.hold_expires_at,
            )
        )
        self._event(booking, actor_user_id, "booking.accepted", "REQUESTED", "HOLD_CONFIRMED")

        for participant in self._active_participants(booking.id):
            self.session.add(
                BookingPayment(
                    booking_id=booking.id,
                    participant_id=participant.id,
                    version=booking.payment_version,
                    amount_cents=participant.contribution_cents,
                    status="PENDING",
                )
            )
        booking.status = "PAYMENT_PENDING"
        booking.payment_opened_at = now
        self._event(
            booking,
            actor_user_id,
            "booking.payment_opened",
            "HOLD_CONFIRMED",
            "PAYMENT_PENDING",
        )
        self._audit(actor_user_id, booking, "booking.accepted", {})
        self._notify_participants(
            booking,
            "booking_accepted",
            "Reserva aceita",
            "A quadra aceitou a reserva. O pagamento ou a quitação por ingressos está aberto.",
            now,
        )
        self.session.flush()
        return self._bundle(booking)

    def decline(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
        *,
        reason: str,
    ) -> BookingBundle:
        booking = self._lock_booking(booking_id)
        self.organizations.require_capability(
            actor_user_id, booking.organization_id, Capability.BOOKINGS_MANAGE
        )
        if booking.status == "DECLINED":
            return self._bundle(booking)
        self._ensure_timer_open(booking.id, "T2")
        if booking.status != "REQUESTED":
            raise BookingTransitionError
        now = utcnow()
        booking.status = "DECLINED"
        booking.declined_at = now
        booking.cancellation_reason = _clean_reason(reason)
        self._finish_timer(booking.id, "T2", "COMPLETED", now)
        self._event(
            booking,
            actor_user_id,
            "booking.declined",
            "REQUESTED",
            "DECLINED",
            reason=booking.cancellation_reason,
        )
        self._audit(
            actor_user_id, booking, "booking.declined", {"reason": booking.cancellation_reason}
        )
        VenueTrustService(self.session).record_booking_event(
            booking, VENUE_DECLINE, occurred_at=now
        )
        self._notify_participants(
            booking,
            "booking_declined",
            "Reserva recusada",
            "A quadra recusou a solicitação. O lobby pode buscar outra quadra.",
            utcnow(),
        )
        self.session.flush()
        return self._bundle(booking)

    # -- T3 -----------------------------------------------------------------

    def simulate_payment(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
    ) -> BookingBundle:
        environment = get_settings().environment
        if not (is_local(environment) or is_demo(environment)):
            raise BookingForbidden
        booking = self._lock_booking(booking_id)
        if booking.closed_lobby_id is not None:
            raise BookingConflict("closed_lobby_managed_by_lobby")
        # O simulador é ação do próprio jogador: a autorização vem antes de
        # qualquer leitura de estado, para não revelar reserva e status a quem
        # não é participante ativo (mesmo 404 do GET).
        participant = self._active_participant(booking.id, actor_user_id)
        if participant is None:
            raise BookingNotFound
        if booking.status == "CONFIRMED":
            return self._bundle(booking)
        if booking.status not in {"PAYMENT_PENDING", "SUBSTITUTING"}:
            raise BookingTransitionError
        if participant.payment_status == "PAID":
            return self._bundle(booking)

        payment = self.session.scalar(
            select(BookingPayment).where(
                BookingPayment.booking_id == booking.id,
                BookingPayment.participant_id == participant.id,
                BookingPayment.version == booking.payment_version,
            )
        )
        if payment is None:
            raise BookingInvalid
        awaiting_substitution = self.session.scalar(
            select(BookingSubstitution.id).where(
                BookingSubstitution.substitute_payment_id == payment.id,
                BookingSubstitution.status == "AWAITING_PAYMENT",
            )
        )
        if awaiting_substitution is None:
            self._ensure_timer_open(booking.id, "T3")
        now = utcnow()
        payment.status = "PAID"
        payment.paid_at = now
        participant.payment_status = "PAID"
        participant.funding_source = "pix"
        self._event(booking, actor_user_id, "payment.simulated", booking.status, booking.status)
        self._confirm_if_all_paid(booking, actor_user_id, now)
        self.session.flush()
        return self._bundle(booking)

    def register_payment_result(
        self,
        booking_id: uuid.UUID,
        payment_id: uuid.UUID,
        *,
        status: str,
        provider_reference: str | None = None,
        paid_at: datetime | None = None,
    ) -> BookingBundle:
        """Aplica o resultado de um PSP/simulador a uma cobrança.

        A confirmação da reserva só ocorre quando todas as vagas ativas estão
        pagas; replay e estados repetidos são idempotentes.
        """

        if status not in {"PAID", "REFUNDED", "FAILED", "EXPIRED", "PENDING"}:
            raise BookingInvalid
        booking = self._lock_booking(booking_id)
        if booking.closed_lobby_id is not None:
            raise BookingConflict("closed_lobby_managed_by_lobby")
        payment = self.session.get(BookingPayment, payment_id)
        if payment is None or payment.booking_id != booking.id:
            raise BookingInvalid
        participant = self.session.get(BookingParticipant, payment.participant_id)
        if participant is None:
            raise BookingInvalid
        if payment.status == status:
            return self._bundle(booking)

        payment.status = status
        if provider_reference:
            payment.provider_reference = provider_reference
        now = paid_at or utcnow()
        if status == "PAID":
            payment.paid_at = now
            participant.payment_status = "PAID"
            participant.funding_source = "pix"
            self._event(booking, None, "payment.confirmed", booking.status, booking.status)
            self._confirm_if_all_paid(booking, None, now)
        elif status == "REFUNDED":
            participant.payment_status = "REFUNDED"
            self._event(booking, None, "payment.refunded", booking.status, booking.status)
        elif status in {"FAILED", "EXPIRED"}:
            participant.payment_status = status
            self._event(booking, None, "payment.failed", booking.status, booking.status)
        self.session.flush()
        return self._bundle(booking)

    def settle_with_tickets(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
    ) -> BookingBundle:
        """Cada participante quita a própria vaga com ingressos (ADR 0042 §2).

        O débito é do saldo do próprio jogador: o ingresso é pessoal e
        intransferível. A reserva confirma quando todas as vagas ativas estão
        quitadas, seja por Pix ou por ingresso.
        """

        booking = self._lock_booking(booking_id)
        if booking.closed_lobby_id is not None:
            raise BookingConflict("closed_lobby_managed_by_lobby")
        # A quitação com ingressos é ação do jogador da própria vaga: a
        # autorização vem antes de qualquer leitura de estado, para não revelar
        # reserva e status a quem não é participante ativo (mesmo 404 do GET).
        participant = self._active_participant(booking.id, actor_user_id)
        if participant is None:
            raise BookingNotFound
        if participant.payment_status == "PAID":
            return self._bundle(booking)
        if self._paid_payment(booking, participant) is not None:
            return self._bundle(booking)
        if participant.tickets_consumed > 0:
            return self._bundle(booking)
        if booking.status != "PAYMENT_PENDING":
            raise BookingTransitionError

        tickets = self._tickets_per_seat(booking)
        if tickets <= 0:
            raise BookingInvalid
        non_paid_tickets, non_paid_source = non_paid_tickets_available(self.session, actor_user_id)
        try:
            if non_paid_tickets >= tickets:
                # Vaga coberta por passe/grátis/admin: não debita player_credit.
                # O lançamento da quadra/taxa para essas fontes é a Etapa 6b.
                consume(
                    self.session,
                    actor_user_id,
                    tickets,
                    ref_type="booking",
                    ref_id=booking.id,
                )
                participant.funding_source = non_paid_source
            else:
                ticket_value = tickets * TICKET_CALIBRATION_CENTS
                if participant.space_charge_cents > ticket_value:
                    raise BookingConflict("ticket_value_below_space")
                if paid_tickets_available(self.session, actor_user_id) < tickets:
                    raise BookingConflict("insufficient_tickets")
                if player_credit_cents(self.session, actor_user_id) < ticket_value:
                    raise BookingConflict("insufficient_credit")
                consume_paid_tickets(
                    self.session,
                    actor_user_id,
                    tickets,
                    ref_type="booking",
                    ref_id=booking.id,
                )
                participant.funding_source = "credit"
                participant.contribution_cents = ticket_value
                participant.fee_charge_cents = ticket_value - participant.space_charge_cents
        except InsufficientTickets as exc:
            raise BookingConflict("insufficient_tickets") from exc

        now = utcnow()
        participant.tickets_consumed = tickets
        participant.settled_with = "tickets"
        participant.payment_status = "PAID"
        self._cancel_pending_payments(booking, participant)
        self._event(
            booking,
            actor_user_id,
            "participant.settled_with_tickets",
            booking.status,
            booking.status,
        )
        self._confirm_if_all_paid(booking, actor_user_id, now)
        self.session.flush()
        return self._bundle(booking)

    def settle_closed_lobby_share(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
        *,
        tickets: int,
        settlement_id: uuid.UUID,
    ) -> BookingBundle:
        """Quita a parte do rateio do lobby fechado com tickets.

        O consumo usa ``consume`` para aproveitar passe/grátis/admin antes dos
        lotes comprados e é idempotente pela reserva/jogador. Como o lobby
        fechado pode ter menos vagas que a capacidade do formato, a cota em
        reais da vaga é limitada ao valor dos tickets efetivamente debitados:
        o lançamento financeiro existe, mas nunca fica negativo.
        """

        booking = self._lock_booking(booking_id)
        participant = self._active_participant(booking.id, actor_user_id)
        if participant is None:
            raise BookingNotFound
        if participant.payment_status == "PAID":
            # Pago por outro caminho: o rateio está inconsistente e não pode
            # marcar a parte como quitada sem debitar os tickets corretos.
            raise BookingConflict("participant_already_paid")
        if booking.status not in {"PAYMENT_PENDING", "SUBSTITUTING"}:
            raise BookingTransitionError
        if tickets <= 0:
            raise BookingInvalid

        non_paid_tickets, non_paid_source = non_paid_tickets_available(self.session, actor_user_id)
        funding_source = (
            non_paid_source
            if non_paid_source is not None and non_paid_tickets >= tickets
            else "credit"
        )
        ticket_value = tickets * TICKET_CALIBRATION_CENTS
        if (
            funding_source == "credit"
            and player_credit_cents(self.session, actor_user_id) < ticket_value
        ):
            raise BookingConflict("insufficient_credit")
        try:
            hold_tickets(
                self.session,
                actor_user_id,
                tickets,
                # O hold pertence ao settlement: no fechamento ele vira consumo
                # da reserva e no cancelamento volta ao lote.
                ref_type="closed_lobby_settlement",
                ref_id=settlement_id,
            )
        except InsufficientTickets as exc:
            raise BookingConflict("insufficient_tickets") from exc

        # O ticket ainda não é consumido: fica reservado até 100% das partes
        # estarem pagas. ``tickets_consumed`` só é preenchido no fechamento.
        participant.settled_with = "tickets"
        participant.payment_status = "PAID"
        participant.funding_source = funding_source
        if funding_source == "credit":
            participant.contribution_cents = ticket_value
            participant.space_charge_cents = min(participant.space_charge_cents, ticket_value)
            participant.fee_charge_cents = ticket_value - participant.space_charge_cents
        self._cancel_pending_payments(booking, participant)
        self._event(
            booking,
            actor_user_id,
            "participant.settled_with_tickets",
            booking.status,
            booking.status,
            details={
                "settlement_id": str(settlement_id),
                "tickets": tickets,
                "ticket_hold": True,
            },
        )
        self.session.flush()
        return self._bundle(booking)

    def mark_closed_lobby_consumed(
        self,
        booking_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        tickets: int,
    ) -> None:
        """Registra o consumo já efetivado do hold no fechamento do lobby."""

        booking = self._lock_booking(booking_id)
        participant = self._active_participant(booking.id, user_id)
        if participant is None:
            raise BookingNotFound
        if participant.tickets_consumed == tickets:
            return
        if participant.tickets_consumed not in (0, tickets):
            raise BookingConflict("tickets_already_consumed")
        participant.tickets_consumed = tickets
        participant.settled_with = "tickets"
        self.session.flush()

    def waive_closed_lobby_share(
        self,
        booking_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> None:
        """Marca a vaga coberta por outro participante como quitada.

        Usado no rateio ``OWNER_100``: quem deve zero não tem consumo nem
        lançamento financeiro, mas conta como vaga paga para a confirmação da
        reserva. Nunca rebaixa uma vaga já paga.
        """

        booking = self._lock_booking(booking_id)
        participant = self._active_participant(booking.id, user_id)
        if participant is None or participant.payment_status == "PAID":
            return
        participant.payment_status = "PAID"
        participant.tickets_consumed = 0
        participant.funding_source = None
        participant.settled_with = None
        participant.contribution_cents = 0
        participant.space_charge_cents = 0
        participant.fee_charge_cents = 0
        self._event(booking, None, "participant.waived", booking.status, booking.status)
        self.session.flush()

    def unseat_closed_lobby_participant(
        self,
        booking_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> None:
        """Remove a vaga ativa do participante expulso, preservando histórico.

        A vaga é desativada (``active = False``), não apagada: eventos,
        presença e auditoria continuam rastreáveis. A reserva mantém ``seats``
        porque o preço da quadra não muda com a saída de um jogador.
        """

        booking = self._lock_booking(booking_id)
        participant = self._active_participant(booking.id, user_id)
        if participant is None:
            return
        participant.active = False
        participant.left_at = ensure_utc(now or utcnow())
        self._event(booking, None, "participant.removed", booking.status, booking.status)
        self.session.flush()

    def confirm_if_all_paid(
        self,
        booking_id: uuid.UUID,
        *,
        actor_user_id: uuid.UUID | None = None,
        now: datetime | None = None,
    ) -> Booking:
        """Expõe a transição idempotente que confirma a reserva paga."""

        booking = self._lock_booking(booking_id)
        self._confirm_if_all_paid(booking, actor_user_id, ensure_utc(now or utcnow()))
        self.session.flush()
        return booking

    def _award_season_progress(
        self,
        booking: Booking,
        participants: list[BookingParticipant],
        now: datetime,
    ) -> None:
        """XP e missões de partida concluída (ADR 0043). Silencioso sem temporada."""

        try:
            season = active_season(self.session, now)
        except SeasonNotFound:
            return
        week = week_start(now)
        for participant in participants:
            award_match_xp(
                self.session,
                user_id=participant.user_id,
                season=season,
                booking_id=booking.id,
            )
            record_mission(
                self.session,
                user_id=participant.user_id,
                season=season,
                week=week,
                code="play_one",
                now=now,
            )
            if self._is_first_visit(participant.user_id, booking.venue_space_id, booking.id):
                award_new_venue_xp(
                    self.session,
                    user_id=participant.user_id,
                    season=season,
                    space_id=booking.venue_space_id,
                )
                record_mission(
                    self.session,
                    user_id=participant.user_id,
                    season=season,
                    week=week,
                    code="new_venue",
                    now=now,
                )

    def _is_first_visit(
        self, user_id: uuid.UUID, space_id: uuid.UUID, booking_id: uuid.UUID
    ) -> bool:
        other = self.session.scalar(
            select(Booking.id)
            .join(BookingParticipant, BookingParticipant.booking_id == Booking.id)
            .where(
                Booking.venue_space_id == space_id,
                Booking.id != booking_id,
                Booking.status == "COMPLETED",
                BookingParticipant.user_id == user_id,
            )
            .limit(1)
        )
        return other is None

    def _cancel_pending_payments(self, booking: Booking, participant: BookingParticipant) -> None:
        """Quem quitou por ingresso não deixa cobrança Pix aberta."""

        pending = self.session.scalars(
            select(BookingPayment).where(
                BookingPayment.booking_id == booking.id,
                BookingPayment.participant_id == participant.id,
                BookingPayment.status == "PENDING",
            )
        ).all()
        for payment in pending:
            payment.status = "CANCELLED"

    def _paid_payment(
        self,
        booking: Booking,
        participant: BookingParticipant,
    ) -> BookingPayment | None:
        return self.session.scalar(
            select(BookingPayment).where(
                BookingPayment.booking_id == booking.id,
                BookingPayment.participant_id == participant.id,
                BookingPayment.version == booking.payment_version,
                BookingPayment.status == "PAID",
            )
        )

    def _refund_tickets(
        self,
        booking: Booking,
        *,
        exclude_user_id: uuid.UUID | None = None,
    ) -> None:
        """Devolve ingressos consumidos, conforme a matriz da ADR 0039.

        A devolução é idempotente pela chave `booking_cancel:{booking_id}:{user}`.
        """

        for participant in self._active_participants(booking.id):
            if participant.tickets_consumed <= 0:
                continue
            if exclude_user_id is not None and participant.user_id == exclude_user_id:
                continue
            refund(
                self.session,
                participant.user_id,
                participant.tickets_consumed,
                ref_type="booking_cancel",
                ref_id=booking.id,
            )
            participant.payment_status = "REFUNDED"

        refunded_participants = [
            participant
            for participant in self._active_participants(booking.id)
            if participant.tickets_consumed > 0
            and participant.funding_source in {"credit", "pass", "free_level", "admin"}
            and (exclude_user_id is None or participant.user_id != exclude_user_id)
        ]
        if refunded_participants:
            from app.modules.ledger.flow import post_booking_refund

            post_booking_refund(self.session, booking, refunded_participants)

    def _booking_format(self, booking: Booking) -> SportFormat | None:
        """Formato da reserva, venha ela do matchmaking ou do lobby fechado."""

        if booking.lobby_id is not None:
            lobby = self.session.get(Lobby, booking.lobby_id)
            format_id = lobby.format_id if lobby is not None else None
        elif booking.closed_lobby_id is not None:
            closed = self.session.get(ClosedLobby, booking.closed_lobby_id)
            format_id = closed.format_id if closed is not None else None
        else:
            format_id = None
        if format_id is None:
            return None
        return self.session.get(SportFormat, format_id)

    def _tickets_per_seat(self, booking: Booking) -> int:
        """Resolve a tabela 2D: snapshot da criação ou fallback pela agenda."""

        if booking.tickets_per_seat:
            return booking.tickets_per_seat
        venue = self.session.get(OrganizationVenue, booking.organization_venue_id)
        space = self.session.get(VenueSpace, booking.venue_space_id)
        fmt = self._booking_format(booking)
        if venue is None or space is None or fmt is None:
            raise BookingInvalid
        if booking.band_id is not None:
            if fmt.team_size in STANDARD_TEAM_SIZES:
                try:
                    return tickets_for(self.session, booking.band_id, fmt.team_size)
                except PricingError as exc:
                    raise BookingConflict("tickets_not_configured") from exc
            return contingency_tickets(booking.total_cents, booking.seats)
        availability = self._availability_for(booking, venue, space)
        if availability.band_id is None:
            raise BookingConflict("band_missing")
        if fmt.team_size in STANDARD_TEAM_SIZES:
            try:
                return tickets_for(self.session, availability.band_id, fmt.team_size)
            except PricingError as exc:
                raise BookingConflict("tickets_not_configured") from exc
        return contingency_tickets(booking.total_cents, booking.seats)

    def _availability_for(
        self,
        booking: Booking,
        venue: OrganizationVenue,
        space: VenueSpace,
    ) -> VenueAvailability:
        try:
            tz = ZoneInfo(venue.timezone)
        except Exception as exc:  # noqa: BLE001
            raise BookingInvalid from exc
        local_start = booking.starts_at.astimezone(tz)
        local_end = booking.ends_at.astimezone(tz)
        availability = self.session.scalar(
            select(VenueAvailability)
            .where(
                VenueAvailability.venue_space_id == space.id,
                VenueAvailability.weekday == local_start.isoweekday(),
                VenueAvailability.start_time <= local_start.time(),
                VenueAvailability.end_time >= local_end.time(),
            )
            .order_by(VenueAvailability.start_time)
            .limit(1)
        )
        if availability is None:
            raise BookingConflict("space_unavailable")
        return availability

    def _confirm_if_all_paid(
        self,
        booking: Booking,
        actor_user_id: uuid.UUID | None,
        now: datetime,
    ) -> None:
        if booking.status not in {"PAYMENT_PENDING", "SUBSTITUTING"}:
            return
        active = self._active_participants(booking.id)
        if not active or not all(item.payment_status == "PAID" for item in active):
            return
        previous = booking.status
        booking.status = "CONFIRMED"
        booking.confirmed_at = now
        self._finish_timer(booking.id, "T3", "COMPLETED", now)
        self._release_hold(booking.id, "CONFIRMED", now)
        self._event(booking, actor_user_id, "booking.confirmed", previous, "CONFIRMED")
        self._audit(actor_user_id, booking, "booking.confirmed", {})
        # A obrigação com o fornecedor nasce na confirmação, não no pagamento
        # individual. Isso cobre Pix, ingressos e composição mista.
        from app.modules.payments.financial import FinancialService

        FinancialService(self.session).ensure_release(booking.id)
        from app.modules.ledger.flow import post_booking_confirmed

        post_booking_confirmed(self.session, booking, active, now=now)
        self._record_fiscal_intent(booking, active)
        notifications = NotificationService(self.session)
        for participant in active:
            if participant.funding_source == "credit":
                # k × 310 é o total pago em tickets; a quadra recebe o valor
                # congelado e o resto é a taxa do JOGA. Não aplicar 20% sobre o
                # total: o percentual é piso do cálculo da reserva, não a taxa
                # efetiva do caminho por tickets.
                total_cents = participant.tickets_consumed * TICKET_CALIBRATION_CENTS
                joga_cents = total_cents - participant.space_charge_cents
                body = (
                    f"Quadra: R$ {participant.space_charge_cents / 100:.2f} · "
                    f"JOGA: R$ {joga_cents / 100:.2f} · "
                    f"Total: R$ {total_cents / 100:.2f}"
                )
            elif participant.funding_source == "pix":
                total_cents = participant.contribution_cents
                joga_cents = participant.fee_charge_cents
                body = (
                    f"Quadra: R$ {participant.space_charge_cents / 100:.2f} · "
                    f"JOGA: R$ {joga_cents / 100:.2f} · "
                    f"Total: R$ {total_cents / 100:.2f}"
                )
            elif participant.funding_source == "pass":
                total_cents = participant.space_charge_cents
                joga_cents = 0
                body = f"Cota do passe · Quadra: R$ {participant.space_charge_cents / 100:.2f}"
            else:
                total_cents = participant.space_charge_cents
                joga_cents = 0
                body = f"Cortesia · Quadra: R$ {participant.space_charge_cents / 100:.2f}"
            notifications.create(
                user_id=participant.user_id,
                kind="booking_confirmed",
                title="Reserva confirmada",
                body=body,
                idempotency_key=f"booking_confirmed:{booking.id}:{participant.user_id}",
                data={
                    "booking_id": str(booking.id),
                    "space_charge_cents": participant.space_charge_cents,
                    "fee_charge_cents": joga_cents,
                    "total_cents": total_cents,
                    "tickets_consumed": participant.tickets_consumed,
                },
                now=now,
            )

    def _record_fiscal_intent(
        self,
        booking: Booking,
        participants: list[BookingParticipant],
    ) -> None:
        """Registra a intenção de NFS-e da quadra contra cada jogador.

        Placeholder: nenhuma chamada externa. O valor é o preço do espaço, sem a
        taxa do JOGA. O CPF vai como snapshot cifrado do perfil; tomador sem CPF
        fica registrado sem o campo e o painel fiscal sinaliza a pendência.
        """
        settings = get_settings()
        if settings.fiscal_mode == "disabled" or not participants:
            return
        organization = self.session.get(Organization, booking.organization_id)
        if organization is None or not organization.legal_document:
            return

        from app.modules.fiscal.service import TakerSnapshot, record_document_intent
        from app.modules.profile.models import UserProfile

        takers: list[TakerSnapshot] = []
        for participant in participants:
            profile = self.session.get(UserProfile, participant.user_id)
            takers.append(
                TakerSnapshot(
                    user_id=participant.user_id,
                    amount_cents=participant.space_charge_cents,
                    cpf_ciphertext=profile.cpf_ciphertext if profile is not None else None,
                    cpf_key_id=profile.cpf_key_id if profile is not None else None,
                )
            )
        record_document_intent(
            self.session,
            booking_id=booking.id,
            issuer_cnpj=organization.legal_document,
            taker_user_id=booking.created_by or participants[0].user_id,
            amount_cents=booking.venue_price_cents,
            takers=takers,
            settings=settings,
        )

    # -- cancelamento/conclusão --------------------------------------------

    def cancel(
        self,
        actor_user_id: uuid.UUID,
        booking_id: uuid.UUID,
        *,
        reason: str,
        by_venue: bool = False,
    ) -> BookingBundle:
        booking = self._lock_booking(booking_id)
        if booking.closed_lobby_id is not None and not by_venue:
            # O jogador cancela pelo lobby, que também libera a quadra e o rateio.
            raise BookingConflict("closed_lobby_managed_by_lobby")
        if by_venue:
            self.organizations.require_capability(
                actor_user_id, booking.organization_id, Capability.BOOKINGS_MANAGE
            )
            target = "CANCELLED_BY_VENUE"
        else:
            self._require_creator_or_org(actor_user_id, booking)
            target = "CANCELLED_BY_PLAYER"
        if booking.status == target:
            return self._bundle(booking)
        if booking.status in TERMINAL_BOOKING_STATUSES:
            raise BookingTransitionError

        now = utcnow()
        cutoff = ensure_utc(booking.starts_at) - timedelta(
            hours=get_settings().cancellation_cutoff_hours
        )
        if not by_venue and now >= cutoff:
            raise BookingConflict("cancellation_closed")
        previous = booking.status
        booking.status = target
        booking.cancelled_at = now
        booking.cancellation_reason = _clean_reason(reason)
        self._release_hold(booking.id, "CANCELLED", now)
        self._finish_running_timers(booking.id, "CANCELLED", now)
        self._event(
            booking,
            actor_user_id,
            "booking.cancelled",
            previous,
            target,
            reason=booking.cancellation_reason,
        )
        if by_venue and previous == "CONFIRMED":
            # ADR 0090 §2.5: só o CANCELLED_BY_VENUE depois de CONFIRMED pesa;
            # cancelamento antes da confirmação segue a ADR 0039 e não é evento.
            VenueTrustService(self.session).record_booking_event(
                booking, VENUE_CANCEL_AFTER_CONFIRMATION, occurred_at=now
            )
        # Antes do cutoff, todo mundo recebe integralmente; a quadra não recebe.
        # Falha da quadra também devolve tudo. Depois do cutoff a API bloqueia
        # o cancelamento do jogador, e o no-show não reembolsa.
        self._refund_tickets(booking)
        from app.modules.payments.financial import FinancialService

        FinancialService(self.session).reverse_for_refund(
            booking.id,
            reason=booking.cancellation_reason or target,
            now=now,
        )
        self._audit(
            actor_user_id,
            booking,
            "booking.cancelled",
            {"status": target, "reason": booking.cancellation_reason},
        )
        self._notify_participants(
            booking,
            "booking_cancelled",
            "Reserva cancelada",
            f"A reserva foi cancelada: {booking.cancellation_reason}",
            now,
        )
        self._notify_org_members(
            booking,
            "booking_cancelled",
            "Reserva cancelada",
            f"A reserva foi cancelada: {booking.cancellation_reason}",
            now,
        )
        self.session.flush()
        return self._bundle(booking)

    def cancel_by_system(
        self,
        booking_id: uuid.UUID,
        *,
        reason: str,
        now: datetime | None = None,
    ) -> BookingBundle:
        """Cancela a reserva por decisão do sistema (T4 sem substituto)."""

        booking = self._lock_booking(booking_id)
        if booking.status in TERMINAL_BOOKING_STATUSES:
            return self._bundle(booking)

        moment = now or utcnow()
        previous = booking.status
        booking.status = "CANCELLED"
        booking.cancelled_at = moment
        booking.cancellation_reason = _clean_reason(reason)
        self._release_hold(booking.id, "CANCELLED", moment)
        self._finish_running_timers(booking.id, "CANCELLED", moment)
        self._event(
            booking,
            None,
            "booking.cancelled",
            previous,
            "CANCELLED",
            reason=booking.cancellation_reason,
        )
        # Reserva que não se confirma: todos recebem os ingressos de volta.
        self._refund_tickets(booking)
        from app.modules.payments.financial import FinancialService

        FinancialService(self.session).reverse_for_refund(
            booking.id,
            reason=booking.cancellation_reason or "cancelled_by_system",
            now=moment,
        )
        self._audit(
            None,
            booking,
            "booking.cancelled",
            {"status": "CANCELLED", "reason": booking.cancellation_reason},
        )
        self._notify_participants(
            booking,
            "booking_cancelled",
            "Reserva cancelada",
            f"A reserva não se confirmou: {booking.cancellation_reason}",
            moment,
        )
        self.session.flush()
        return self._bundle(booking)

    def complete(self, actor_user_id: uuid.UUID, booking_id: uuid.UUID) -> BookingBundle:
        booking = self._lock_booking(booking_id)
        self.organizations.require_capability(
            actor_user_id, booking.organization_id, Capability.BOOKINGS_MANAGE
        )
        if booking.status == "COMPLETED":
            return self._bundle(booking)
        if booking.status != "CONFIRMED":
            raise BookingTransitionError
        booking.status = "COMPLETED"
        booking.completed_at = utcnow()
        trust = TrustService(self.session)
        present = [
            participant
            for participant in self._active_participants(booking.id)
            if participant.presence_status == "PRESENT"
        ]
        for participant in present:
            trust.apply_event(
                participant.user_id,
                "match_completed",
                details={"booking_id": str(booking.id)},
                now=booking.completed_at,
            )
        self._award_season_progress(booking, present, booking.completed_at)
        VenueTrustService(self.session).record_clean_completion(
            booking, occurred_at=booking.completed_at
        )
        self._event(booking, actor_user_id, "booking.completed", "CONFIRMED", "COMPLETED")
        self._audit(actor_user_id, booking, "booking.completed", {})
        self._notify_participants(
            booking,
            "booking_completed",
            "Partida concluída",
            "A partida foi marcada como concluída pelo estabelecimento.",
            booking.completed_at,
        )
        self.session.flush()
        return self._bundle(booking)

    # -- expiração ----------------------------------------------------------

    def expire_due(self, *, now: datetime | None = None) -> int:
        moment = now or utcnow()
        timers = list(
            self.session.scalars(
                select(BookingTimer).where(
                    BookingTimer.status == "RUNNING",
                    BookingTimer.deadline_at <= moment,
                )
            ).all()
        )
        expired = 0
        for timer in timers:
            booking = self._lock_booking(timer.booking_id)
            if timer.status != "RUNNING":
                continue
            if timer.timer_type == "T1" and booking.status == "PARTICIPANT_CONFIRMATION":
                booking.status = "EXPIRED"
                booking.expired_at = moment
                self._expire_timer(timer, moment)
            elif timer.timer_type == "T2" and booking.status == "REQUESTED":
                booking.status = "EXPIRED"
                booking.expired_at = moment
                self._expire_timer(timer, moment)
                # Sem resposta dentro do T2: o prazo de resposta da quadra
                # venceu, o fato mais grave do desfecho (ADR 0090 §2.5).
                VenueTrustService(self.session).record_booking_event(
                    booking, T2_SLA_BREACH, occurred_at=ensure_utc(timer.deadline_at)
                )
            elif timer.timer_type == "T3" and booking.status in {
                "PAYMENT_PENDING",
                "SUBSTITUTING",
            }:
                booking.status = "CANCELLED"
                booking.cancelled_at = moment
                booking.cancellation_reason = "t3_expired"
                self._expire_timer(timer, moment)
                self._release_hold(booking.id, "EXPIRED", moment)
                self._refund_tickets(booking)
            else:
                continue
            self._event(
                booking,
                None,
                f"{timer.timer_type.lower()}.expired",
                None,
                booking.status,
            )
            self._audit(None, booking, f"booking.{timer.timer_type.lower()}_expired", {})
            expired += 1
        self.session.flush()
        return expired

    # -- leitura ------------------------------------------------------------

    def create_from_lobby(
        self,
        actor_user_id: uuid.UUID,
        lobby_id: uuid.UUID,
    ) -> BookingBundle:
        """Escolhe a quadra comercial elegível e cria a reserva do lobby.

        Ordena por distância ao centro do lobby e depois por preço. A escolha
        explícita continua disponível em ``POST /bookings``.
        """

        existing = self.session.scalar(select(Booking).where(Booking.lobby_id == lobby_id))
        if existing is not None:
            self._require_access(actor_user_id, existing)
            return self._bundle(existing)

        lobby = self.session.get(Lobby, lobby_id)
        if lobby is None:
            raise BookingNotFound
        if lobby.status != "scheduled":
            raise BookingInvalid
        if lobby.court_preference == "PUBLIC_ONLY":
            raise BookingConflict("no_bookable_space")
        participants = list(
            self.session.scalars(
                select(LobbyParticipant).where(LobbyParticipant.lobby_id == lobby.id)
            ).all()
        )
        if not any(item.user_id == actor_user_id for item in participants):
            raise BookingForbidden
        format_ = self.session.get(SportFormat, lobby.format_id)
        if format_ is None:
            raise BookingInvalid

        candidates = self._bookable_candidates(lobby, format_)
        if not candidates:
            raise BookingConflict("no_bookable_space")
        last_conflict: BookingConflict | None = None
        for venue, space, _distance in candidates:
            try:
                return self.create(
                    actor_user_id,
                    lobby_id=lobby.id,
                    organization_venue_id=venue.id,
                    venue_space_id=space.id,
                    starts_at=ensure_utc(lobby.scheduled_start_at),
                    ends_at=ensure_utc(lobby.scheduled_end_at),
                )
            except BookingConflict as exc:
                last_conflict = exc
                continue
        raise last_conflict or BookingConflict("no_bookable_space")

    # -- lobby fechado (Fase 2B1) ------------------------------------------

    def court_candidates(
        self,
        *,
        sport_id: uuid.UUID,
        team_size: int,
        seats: int,
        starts_at: datetime,
        ends_at: datetime,
        band_code: str,
        origin_lat: float | None = None,
        origin_lng: float | None = None,
        exclude_booking_id: uuid.UUID | None = None,
        now: datetime | None = None,
    ) -> list[CourtCandidate]:
        """Espaços disponíveis na janela e na categoria vencedora.

        A categoria ``PUBLIC`` (ADR 0055) só lista quadra pública gratuita:
        organização ``is_platform``, estabelecimento ``is_public`` e preço zero
        no espaço e na agenda. As categorias privadas usam a faixa resolvida
        pelo preço da agenda (``resolve_band``), exatamente como a reserva.
        Espaço com bloqueio, reserva ativa ou fora do expediente não entra.
        """

        moment = ensure_utc(now or utcnow())
        start = ensure_utc(starts_at)
        end = ensure_utc(ends_at)
        if end <= start:
            raise BookingInvalid
        settings = get_settings()
        lead = timedelta(
            minutes=settings.booking_t1_minutes
            + settings.booking_t2_max_minutes
            + settings.booking_t3_minutes
            + settings.booking_payment_buffer_minutes
        )
        if moment + lead >= start:
            return []

        rows = self.session.execute(
            select(Organization, OrganizationVenue, VenueSpace)
            .join(OrganizationVenue, OrganizationVenue.organization_id == Organization.id)
            .join(VenueSpace, VenueSpace.organization_venue_id == OrganizationVenue.id)
            .join(VenueSport, VenueSport.venue_space_id == VenueSpace.id)
            .where(
                Organization.status == "active",
                or_(
                    Organization.is_platform.is_(True),
                    Organization.verification_status == "verified",
                ),
                OrganizationVenue.status == "active",
                VenueSpace.status == "active",
                VenueSport.sport_id == sport_id,
            )
            .order_by(OrganizationVenue.name.asc(), VenueSpace.name.asc())
        ).all()

        candidates: list[CourtCandidate] = []
        for organization, venue, space in rows:
            try:
                price_cents = self._validate_space_window(
                    venue,
                    space,
                    start,
                    end,
                    check_hold=True,
                    exclude_booking_id=exclude_booking_id,
                )
            except BookingError:
                continue
            is_public = bool(organization.is_platform and venue.is_public)
            if band_code == "PUBLIC":
                if not is_public or price_cents != 0:
                    continue
                band_id = None
                band_code_row = None
                tickets: int | None = None
            else:
                if is_public:
                    continue
                if not payout_ready(organization):
                    continue
                try:
                    band = resolve_band(self.session, price_cents)
                except PricingError:
                    continue
                if band.code != band_code:
                    continue
                band_id = band.id
                band_code_row = band.code
                if team_size in STANDARD_TEAM_SIZES:
                    try:
                        tickets = tickets_for(self.session, band.id, team_size)
                    except PricingError:
                        continue
                else:
                    if seats <= 0:
                        continue
                    fee_cents = compute_fee_cents(
                        price_cents,
                        settings.fee_percent_bps,
                        settings.fee_min_cents,
                    )
                    tickets = contingency_tickets(price_cents + fee_cents, seats)

            distance: float | None = None
            if (
                origin_lat is not None
                and origin_lng is not None
                and venue.latitude is not None
                and venue.longitude is not None
            ):
                distance = haversine_km(
                    origin_lat,
                    origin_lng,
                    venue.latitude,
                    venue.longitude,
                )
            candidates.append(
                CourtCandidate(
                    venue=venue,
                    space=space,
                    price_cents=price_cents,
                    band_id=band_id,
                    band_code=band_code_row,
                    tickets_per_seat=tickets,
                    distance_km=distance,
                    is_public=is_public,
                )
            )

        candidates.sort(
            key=lambda item: (
                item.distance_km is None,
                item.distance_km if item.distance_km is not None else 0.0,
                item.price_cents,
                str(item.space.id),
            )
        )
        return candidates

    def create_for_closed_lobby(
        self,
        actor_user_id: uuid.UUID,
        *,
        closed_lobby_id: uuid.UUID,
        organization_venue_id: uuid.UUID,
        venue_space_id: uuid.UUID,
        starts_at: datetime,
        ends_at: datetime,
        participant_user_ids: list[uuid.UUID],
        team_size: int,
        band_code: str,
    ) -> BookingBundle:
        """Cria a reserva do lobby fechado, sem cobrança nem consumo.

        A reserva nasce ``PAYMENT_PENDING`` com o rateio padrão igual entre as
        vagas ativas; split customizado e consumo pertencem à Fase 2B2. O
        servidor revalida a categoria pelo preço da agenda, para que o cliente
        não escolha espaço fora da faixa vencedora.
        """

        existing = self.session.scalar(
            select(Booking).where(Booking.closed_lobby_id == closed_lobby_id)
        )
        if existing is not None:
            self._require_access(actor_user_id, existing)
            return self._bundle(existing)

        seats = len(participant_user_ids)
        if seats <= 0:
            raise BookingInvalid
        venue = self.session.get(OrganizationVenue, organization_venue_id)
        if venue is None or venue.status != "active":
            raise BookingInvalid
        organization = self.session.get(Organization, venue.organization_id)
        if organization is None or organization.status != "active":
            raise BookingInvalid
        if not payout_ready(organization):
            raise BookingConflict("payout_not_ready")
        space = self.session.scalar(
            select(VenueSpace).where(
                VenueSpace.id == venue_space_id,
                VenueSpace.organization_venue_id == venue.id,
                VenueSpace.status == "active",
            )
        )
        if space is None:
            raise BookingInvalid

        start = ensure_utc(starts_at)
        end = ensure_utc(ends_at)
        self._validate_timezone_window(start, end)
        price_cents = self._validate_space_window(venue, space, start, end, check_hold=True)
        try:
            band = resolve_band(self.session, price_cents)
        except PricingError as exc:
            raise BookingConflict("band_missing") from exc
        if band.code != band_code:
            raise BookingConflict("space_out_of_category")

        now = utcnow()
        settings = get_settings()
        lead = timedelta(
            minutes=settings.booking_t1_minutes
            + settings.booking_t2_max_minutes
            + settings.booking_t3_minutes
            + settings.booking_payment_buffer_minutes
        )
        if now + lead >= start:
            raise BookingConflict("insufficient_lead_time")

        fee_cents = compute_fee_cents(
            price_cents,
            settings.fee_percent_bps,
            settings.fee_min_cents,
        )
        if team_size in STANDARD_TEAM_SIZES:
            try:
                tickets = tickets_for(self.session, band.id, team_size)
            except PricingError as exc:
                raise BookingConflict("tickets_not_configured") from exc
        else:
            tickets = contingency_tickets(price_cents + fee_cents, seats)

        booking = Booking(
            lobby_id=None,
            closed_lobby_id=closed_lobby_id,
            organization_id=venue.organization_id,
            organization_venue_id=venue.id,
            venue_space_id=space.id,
            created_by=actor_user_id,
            status="PAYMENT_PENDING",
            starts_at=start,
            ends_at=end,
            price_cents=price_cents,
            venue_price_cents=price_cents,
            fee_cents=fee_cents,
            fee_percent_applied=settings.fee_percent_bps,
            total_cents=price_cents + fee_cents,
            pricing_version="adr0049_v1",
            band_id=band.id,
            tickets_per_seat=tickets,
            seats=seats,
            policy_version="v1",
            cancellation_policy="full_refund_until_confirmed",
            players_per_team=team_size,
        )
        try:
            with self.session.begin_nested():
                self.session.add(booking)
                self.session.flush()
        except IntegrityError as exc:
            existing = self.session.scalar(
                select(Booking).where(Booking.closed_lobby_id == closed_lobby_id)
            )
            if existing is not None:
                return self._bundle(existing)
            raise BookingConflict("booking_conflict") from exc

        space_charges = _split_price(price_cents, seats)
        fee_charges = _split_price(fee_cents, seats)
        for seat, user_id in enumerate(participant_user_ids, start=1):
            self.session.add(
                BookingParticipant(
                    booking_id=booking.id,
                    user_id=user_id,
                    seat=seat,
                    contribution_cents=space_charges[seat - 1] + fee_charges[seat - 1],
                    space_charge_cents=space_charges[seat - 1],
                    fee_charge_cents=fee_charges[seat - 1],
                )
            )
        self._event(
            booking,
            actor_user_id,
            "booking.created",
            None,
            booking.status,
            details={
                "seats": seats,
                "price_cents": price_cents,
                "closed_lobby_id": str(closed_lobby_id),
            },
        )
        self._audit(
            actor_user_id,
            booking,
            "booking.created",
            {"seats": seats, "closed_lobby_id": str(closed_lobby_id)},
        )
        self.session.flush()
        return self._bundle(booking)

    def _bookable_candidates(
        self,
        lobby: Lobby,
        format_: SportFormat,
    ) -> list[tuple[OrganizationVenue, VenueSpace, float | None]]:
        rows = self.session.execute(
            select(OrganizationVenue, VenueSpace)
            .join(Organization, Organization.id == OrganizationVenue.organization_id)
            .join(VenueSpace, VenueSpace.organization_venue_id == OrganizationVenue.id)
            .join(VenueSport, VenueSport.venue_space_id == VenueSpace.id)
            .where(
                Organization.status == "active",
                or_(
                    Organization.is_platform.is_(True),
                    Organization.verification_status == "verified",
                ),
                OrganizationVenue.status == "active",
                VenueSpace.status == "active",
                VenueSport.sport_id == format_.sport_id,
            )
            .order_by(OrganizationVenue.name, VenueSpace.name)
        ).all()

        candidates: list[tuple[OrganizationVenue, VenueSpace, float | None]] = []
        start = ensure_utc(lobby.scheduled_start_at)
        end = ensure_utc(lobby.scheduled_end_at)
        for venue, space in rows:
            organization = self.session.get(Organization, venue.organization_id)
            if organization is None or not payout_ready(organization):
                continue
            if venue.latitude is not None and venue.longitude is not None:
                distance = haversine_km(
                    lobby.center_lat,
                    lobby.center_lng,
                    venue.latitude,
                    venue.longitude,
                )
                if distance > lobby.radius_km:
                    continue
            else:
                distance = None
            try:
                self._validate_space_window(venue, space, start, end, check_hold=True)
            except BookingError:
                continue
            candidates.append((venue, space, distance))

        candidates.sort(
            key=lambda item: (
                item[2] is None,
                item[2] if item[2] is not None else 0.0,
                self._space_price(item[1], item[0], start, end),
                str(item[1].id),
            )
        )
        return candidates

    def _space_price(
        self,
        space: VenueSpace,
        venue: OrganizationVenue,
        start: datetime,
        end: datetime,
    ) -> int:
        try:
            return self._validate_space_window(venue, space, start, end, check_hold=False)
        except BookingError:
            return 10_000_000

    def get(self, actor_user_id: uuid.UUID, booking_id: uuid.UUID) -> BookingBundle:
        booking = self.session.get(Booking, booking_id)
        if booking is None:
            raise BookingNotFound
        self._require_access(actor_user_id, booking)
        return self._bundle(booking)

    def viewer_is_org(self, actor_user_id: uuid.UUID, booking: Booking) -> bool:
        """Indica se o ator vê a reserva como membro da organização."""

        try:
            self.organizations.require_capability(
                actor_user_id, booking.organization_id, Capability.BOOKINGS_READ
            )
        except (OrganizationNotFound, Forbidden):
            return False
        return True

    def list_for_user(
        self,
        actor_user_id: uuid.UUID,
        *,
        status: str | None = None,
        starts_from: datetime | None = None,
        starts_to: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> BookingPage:
        conditions = [BookingParticipant.user_id == actor_user_id]
        if status is not None:
            conditions.append(Booking.status == status)
        if starts_from is not None:
            conditions.append(Booking.starts_at >= starts_from)
        if starts_to is not None:
            conditions.append(Booking.starts_at < starts_to)
        base = (
            select(Booking)
            .join(BookingParticipant, BookingParticipant.booking_id == Booking.id)
            .where(*conditions)
        )
        total = int(
            self.session.scalar(
                select(func.count(func.distinct(Booking.id)))
                .select_from(Booking)
                .join(BookingParticipant, BookingParticipant.booking_id == Booking.id)
                .where(*conditions)
            )
            or 0
        )
        rows = (
            self.session.scalars(
                base.order_by(Booking.created_at.desc(), Booking.id.desc())
                .offset(offset)
                .limit(limit)
            )
            .unique()
            .all()
        )
        return BookingPage(bundles=[self._bundle(row) for row in rows], total=total)

    def list_for_organization(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        *,
        status: str | None = None,
        starts_from: datetime | None = None,
        starts_to: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> BookingPage:
        self.organizations.require_capability(
            actor_user_id, organization_id, Capability.BOOKINGS_READ
        )
        conditions = [Booking.organization_id == organization_id]
        if status is not None:
            conditions.append(Booking.status == status)
        if starts_from is not None:
            conditions.append(Booking.starts_at >= starts_from)
        if starts_to is not None:
            conditions.append(Booking.starts_at < starts_to)
        total = int(
            self.session.scalar(select(func.count()).select_from(Booking).where(*conditions)) or 0
        )
        rows = self.session.scalars(
            select(Booking)
            .where(*conditions)
            .order_by(Booking.created_at.desc(), Booking.id.desc())
            .offset(offset)
            .limit(limit)
        ).all()
        return BookingPage(bundles=[self._bundle(row) for row in rows], total=total)

    # -- auxiliares ---------------------------------------------------------

    def _bundle(self, booking: Booking) -> BookingBundle:
        participants = list(
            self.session.scalars(
                select(BookingParticipant)
                .where(BookingParticipant.booking_id == booking.id)
                .order_by(BookingParticipant.seat, BookingParticipant.created_at)
            ).all()
        )
        timers = list(
            self.session.scalars(
                select(BookingTimer)
                .where(BookingTimer.booking_id == booking.id)
                .order_by(BookingTimer.started_at)
            ).all()
        )
        hold = self.session.scalar(
            select(BookingHold)
            .where(BookingHold.booking_id == booking.id)
            .order_by(BookingHold.created_at.desc())
            .limit(1)
        )
        payments = list(
            self.session.scalars(
                select(BookingPayment)
                .where(BookingPayment.booking_id == booking.id)
                .order_by(BookingPayment.created_at)
            ).all()
        )
        venue = self.session.get(OrganizationVenue, booking.organization_venue_id)
        space = self.session.get(VenueSpace, booking.venue_space_id)
        format_ = self._booking_format(booking)
        band: PricingBand | None = None
        tickets_per_seat: int | None = None
        if booking.band_id is not None:
            band = self.session.get(PricingBand, booking.band_id)
        elif venue is not None and space is not None:
            try:
                availability = self._availability_for(booking, venue, space)
            except (BookingError, PricingError):
                availability = None
            if availability is not None and availability.band_id is not None:
                band = self.session.get(PricingBand, availability.band_id)
        if band is not None and format_ is not None:
            if booking.tickets_per_seat:
                tickets_per_seat = booking.tickets_per_seat
            else:
                try:
                    tickets_per_seat = tickets_for(self.session, band.id, format_.team_size)
                except PricingError:
                    tickets_per_seat = None
        return BookingBundle(
            booking=booking,
            participants=participants,
            timers=timers,
            hold=hold,
            payments=payments,
            organization_venue_name=venue.name if venue is not None else None,
            venue_space_name=space.name if space is not None else None,
            format_id=format_.id if format_ is not None else None,
            format_name=format_.name if format_ is not None else None,
            band_code=band.code if band is not None else None,
            band_label=band.label if band is not None else None,
            tickets_per_seat=tickets_per_seat,
            timezone=venue.timezone if venue is not None else None,
        )

    def _lock_booking(self, booking_id: uuid.UUID) -> Booking:
        booking = self.session.scalar(
            select(Booking).where(Booking.id == booking_id).with_for_update()
        )
        if booking is None:
            raise BookingNotFound
        return booking

    def _active_participants(self, booking_id: uuid.UUID) -> list[BookingParticipant]:
        return list(
            self.session.scalars(
                select(BookingParticipant).where(
                    BookingParticipant.booking_id == booking_id,
                    BookingParticipant.active.is_(True),
                )
            ).all()
        )

    def _active_participant(
        self, booking_id: uuid.UUID, user_id: uuid.UUID
    ) -> BookingParticipant | None:
        return self.session.scalar(
            select(BookingParticipant).where(
                BookingParticipant.booking_id == booking_id,
                BookingParticipant.user_id == user_id,
                BookingParticipant.active.is_(True),
            )
        )

    def _require_access(self, actor_user_id: uuid.UUID, booking: Booking) -> None:
        if self._active_participant(booking.id, actor_user_id) is not None:
            return
        try:
            self.organizations.require_capability(
                actor_user_id, booking.organization_id, Capability.BOOKINGS_READ
            )
        except (OrganizationNotFound, Forbidden) as exc:
            raise BookingNotFound from exc

    def _require_creator_or_org(self, actor_user_id: uuid.UUID, booking: Booking) -> None:
        if booking.created_by == actor_user_id:
            return
        try:
            self.organizations.require_capability(
                actor_user_id, booking.organization_id, Capability.BOOKINGS_MANAGE
            )
        except (OrganizationNotFound, Forbidden) as exc:
            raise BookingForbidden from exc

    def _start_t2(self, booking: Booking, actor_user_id: uuid.UUID) -> None:
        settings = get_settings()
        now = utcnow()
        previous = booking.status
        venue = self.session.get(OrganizationVenue, booking.organization_venue_id)
        if venue is None:
            raise BookingInvalid
        hours = list(
            self.session.scalars(
                select(VenueBusinessHour).where(VenueBusinessHour.organization_venue_id == venue.id)
            ).all()
        )
        closures = list(
            self.session.scalars(
                select(VenueClosure).where(
                    VenueClosure.organization_venue_id == venue.id,
                    VenueClosure.ends_at > now,
                )
            ).all()
        )
        deadline = business_deadline(
            now,
            settings.booking_t2_minutes,
            settings.booking_t2_max_minutes,
            hours,
            closures,
            timezone=venue.timezone,
        )
        booking.status = "REQUESTED"
        booking.response_due_at = deadline
        self._finish_timer(booking.id, "T1", "COMPLETED", now)
        self.session.add(
            BookingTimer(
                booking_id=booking.id,
                timer_type="T2",
                status="RUNNING",
                started_at=now,
                deadline_at=booking.response_due_at,
            )
        )
        self._event(booking, actor_user_id, "booking.requested", previous, "REQUESTED")
        self._audit(actor_user_id, booking, "booking.requested", {})
        self._notify_org_members(
            booking,
            "booking_requested",
            "Nova solicitação de reserva",
            f"Uma reserva foi solicitada para {booking.starts_at.isoformat()}.",
            now,
        )

    def _finish_timer(
        self, booking_id: uuid.UUID, timer_type: str, status: str, now: datetime
    ) -> None:
        timer = self.session.scalar(
            select(BookingTimer).where(
                BookingTimer.booking_id == booking_id,
                BookingTimer.timer_type == timer_type,
            )
        )
        if timer is not None and timer.status == "RUNNING":
            timer.status = status
            timer.ended_at = now

    def _expire_timer(self, timer: BookingTimer, now: datetime) -> None:
        timer.status = "EXPIRED"
        timer.ended_at = now

    def _ensure_timer_open(self, booking_id: uuid.UUID, timer_type: str) -> None:
        timer = self.session.scalar(
            select(BookingTimer).where(
                BookingTimer.booking_id == booking_id,
                BookingTimer.timer_type == timer_type,
                BookingTimer.status == "RUNNING",
            )
        )
        if timer is None:
            raise BookingTransitionError
        deadline = timer.deadline_at
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=UTC)
        if deadline <= utcnow():
            raise BookingConflict(f"{timer_type.lower()}_expired")

    def _finish_running_timers(self, booking_id: uuid.UUID, status: str, now: datetime) -> None:
        for timer in self.session.scalars(
            select(BookingTimer).where(
                BookingTimer.booking_id == booking_id,
                BookingTimer.status == "RUNNING",
            )
        ).all():
            timer.status = status
            timer.ended_at = now

    def _release_hold(self, booking_id: uuid.UUID, reason: str, now: datetime) -> None:
        for hold in self.session.scalars(
            select(BookingHold).where(
                BookingHold.booking_id == booking_id,
                BookingHold.status == "ACTIVE",
            )
        ).all():
            hold.status = "EXPIRED" if reason == "EXPIRED" else "RELEASED"
            hold.released_at = now
            hold.release_reason = reason

    def _validate_timezone_window(self, starts_at: datetime, ends_at: datetime) -> None:
        if starts_at.tzinfo is None or ends_at.tzinfo is None:
            raise BookingInvalid
        if ends_at <= starts_at:
            raise BookingInvalid

    def _validate_space_window(
        self,
        venue: OrganizationVenue,
        space: VenueSpace,
        starts_at: datetime,
        ends_at: datetime,
        *,
        check_hold: bool,
        exclude_booking_id: uuid.UUID | None = None,
    ) -> int:
        try:
            tz = ZoneInfo(venue.timezone)
        except Exception as exc:  # noqa: BLE001
            raise BookingInvalid from exc
        local_start = starts_at.astimezone(tz)
        local_end = ends_at.astimezone(tz)
        if local_start.date() != local_end.date():
            raise BookingInvalid
        availability = self.session.scalar(
            select(VenueAvailability)
            .where(
                VenueAvailability.venue_space_id == space.id,
                VenueAvailability.weekday == local_start.isoweekday(),
                VenueAvailability.start_time <= local_start.time(),
                VenueAvailability.end_time >= local_end.time(),
            )
            .order_by(VenueAvailability.start_time)
            .limit(1)
        )
        if availability is None:
            raise BookingConflict("space_unavailable")

        blackout = self.session.scalar(
            select(VenueBlackout).where(
                VenueBlackout.venue_space_id == space.id,
                VenueBlackout.starts_at < ends_at,
                VenueBlackout.ends_at > starts_at,
            )
        )
        if blackout is not None:
            raise BookingConflict("space_unavailable")
        if check_hold:
            hold_query = select(BookingHold).where(
                BookingHold.venue_space_id == space.id,
                BookingHold.status == "ACTIVE",
                BookingHold.starts_at < ends_at,
                BookingHold.ends_at > starts_at,
            )
            if exclude_booking_id is not None:
                hold_query = hold_query.where(BookingHold.booking_id != exclude_booking_id)
            if self.session.scalar(hold_query) is not None:
                raise BookingConflict("space_unavailable")

            booking_query = select(Booking).where(
                Booking.venue_space_id == space.id,
                Booking.status.in_(SPACE_BLOCKING_STATUSES),
                Booking.starts_at < ends_at,
                Booking.ends_at > starts_at,
            )
            if exclude_booking_id is not None:
                booking_query = booking_query.where(Booking.id != exclude_booking_id)
            if self.session.scalar(booking_query) is not None:
                raise BookingConflict("space_unavailable")
        return availability.price_cents

    def _event(
        self,
        booking: Booking,
        actor_user_id: uuid.UUID | None,
        event_type: str,
        from_status: str | None,
        to_status: str | None,
        *,
        reason: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        self.session.add(
            BookingEvent(
                booking_id=booking.id,
                actor_user_id=actor_user_id,
                event_type=event_type,
                from_status=from_status,
                to_status=to_status,
                reason=reason,
                details=details,
            )
        )

    def _audit(
        self,
        actor_user_id: uuid.UUID | None,
        booking: Booking,
        action: str,
        details: dict[str, Any],
    ) -> None:
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=booking.organization_id,
            action=action,
            resource_type="booking",
            resource_id=booking.id,
            details=details,
        )

    def _notify_org_members(
        self,
        booking: Booking,
        kind: str,
        title: str,
        body: str,
        now: datetime,
    ) -> None:
        user_ids = list(
            self.session.scalars(
                select(OrganizationMembership.user_id).where(
                    OrganizationMembership.organization_id == booking.organization_id
                )
            ).all()
        )
        NotificationService(self.session).create_many(
            user_ids,
            kind=kind,
            title=title,
            body=body,
            idempotency_key_prefix=f"{kind}:{booking.id}",
            data={
                "booking_id": str(booking.id),
                "organization_id": str(booking.organization_id),
            },
            now=now,
        )

    def _notify_participants(
        self,
        booking: Booking,
        kind: str,
        title: str,
        body: str,
        now: datetime | None,
    ) -> None:
        user_ids = [item.user_id for item in self._active_participants(booking.id)]
        NotificationService(self.session).create_many(
            user_ids,
            kind=kind,
            title=title,
            body=body,
            idempotency_key_prefix=f"{kind}:{booking.id}",
            data={"booking_id": str(booking.id)},
            now=now,
        )


def _split_price(price_cents: int, seats: int) -> list[int]:
    base, remainder = divmod(price_cents, seats)
    return [base + (1 if index < remainder else 0) for index in range(seats)]


def _clean_reason(value: str) -> str:
    normalized = " ".join(value.split())
    if not 1 <= len(normalized) <= 200:
        raise BookingInvalid
    return normalized


__all__ = [
    "BookingBundle",
    "BookingConflict",
    "BookingError",
    "BookingForbidden",
    "BookingInvalid",
    "BookingNotFound",
    "BookingService",
    "BookingTransitionError",
    "CourtCandidate",
]
