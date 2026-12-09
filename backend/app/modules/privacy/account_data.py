"""Exportação e apagamento dos dados pessoais do jogador (ADR 0091).

A exportação lê somente linhas do próprio ``user_id``. O apagamento mantém a
linha ``users`` e o histórico financeiro/fiscal/competitivo; credenciais,
preferências e dados de contato são removidos. Telefone é persistido apenas
como HMAC, então a exportação confirma a presença e os instantes, sem revelar
hash ou número.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.modules.bookings.models import Booking, BookingParticipant
from app.modules.email.models import UserEmail
from app.modules.identity.audit import record_audit
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.identity.models import PasskeyCredential, User, UserPassword, UserPhone
from app.modules.identity.sessions import SessionService
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby, LobbyParticipant
from app.modules.payments.models import PurchasePayment
from app.modules.privacy.service import (
    AccountRestricted,
    PrivacyService,
    PrivacyUserNotFound,
)
from app.modules.profile.models import (
    Availability,
    Sport,
    SportFormat,
    UserProfile,
    UserRegion,
    UserSportProfile,
)
from app.modules.tickets.models import TicketLedgerEntry, TicketLot


class InvalidConfirmation(Exception):
    """Confirmação destrutiva ausente ou diferente de ``APAGAR``."""


@dataclass(frozen=True)
class DeletionResult:
    user_id: uuid.UUID
    status: str
    emails_removed: int
    phones_removed: int
    passwords_removed: int
    passkeys_removed: int
    sports_removed: int
    availability_removed: int
    region_removed: int
    sessions_revoked: int


class AccountDataService:
    """Exportação e apagamento do titular; sempre filtrado pelo próprio id."""

    def __init__(self, session: Session, privacy: PrivacyService) -> None:
        self._session = session
        self._privacy = privacy

    def delete_account(
        self,
        user_id: uuid.UUID,
        *,
        sessions: SessionService,
        confirm: str,
        now: datetime | None = None,
    ) -> DeletionResult:
        if confirm != "APAGAR":
            raise InvalidConfirmation
        moment = ensure_utc(now or utcnow())
        user = self._session.get(User, user_id)
        if user is None:
            raise PrivacyUserNotFound
        if user.status != "active" or self._privacy.restricted_for_user(user_id):
            raise AccountRestricted("conta não pode apagar os dados")

        emails = list(
            self._session.scalars(select(UserEmail.id).where(UserEmail.user_id == user_id))
        )
        phones = list(
            self._session.scalars(select(UserPhone.id).where(UserPhone.user_id == user_id))
        )
        password = self._session.get(UserPassword, user_id)
        passkeys = list(
            self._session.scalars(
                select(PasskeyCredential.id).where(PasskeyCredential.user_id == user_id)
            )
        )
        sports = list(
            self._session.scalars(
                select(UserSportProfile.id).where(UserSportProfile.user_id == user_id)
            )
        )
        availability = list(
            self._session.scalars(select(Availability.id).where(Availability.user_id == user_id))
        )
        region = self._session.get(UserRegion, user_id)

        self._session.execute(delete(UserEmail).where(UserEmail.user_id == user_id))
        self._session.execute(delete(UserPhone).where(UserPhone.user_id == user_id))
        self._session.execute(delete(UserPassword).where(UserPassword.user_id == user_id))
        self._session.execute(delete(PasskeyCredential).where(PasskeyCredential.user_id == user_id))
        self._session.execute(delete(UserSportProfile).where(UserSportProfile.user_id == user_id))
        self._session.execute(delete(Availability).where(Availability.user_id == user_id))
        self._session.execute(delete(UserRegion).where(UserRegion.user_id == user_id))

        profile = self._session.get(UserProfile, user_id)
        if profile is not None:
            profile.display_name = None
            profile.bio = None
        user.email = None
        user.status = "deleted"
        user.suspended_until = None
        revoked = sessions.revoke_all(user_id, reason="account_deleted", now=moment)
        self._session.flush()

        result = DeletionResult(
            user_id=user_id,
            status=user.status,
            emails_removed=len(emails),
            phones_removed=len(phones),
            passwords_removed=1 if password is not None else 0,
            passkeys_removed=len(passkeys),
            sports_removed=len(sports),
            availability_removed=len(availability),
            region_removed=1 if region is not None else 0,
            sessions_revoked=revoked,
        )
        record_audit(
            self._session,
            actor_user_id=user_id,
            action="privacy.account_deleted",
            resource_type="user",
            resource_id=user_id,
            reason="titular solicitou apagamento",
            details={
                "emails_removed": result.emails_removed,
                "phones_removed": result.phones_removed,
                "passwords_removed": result.passwords_removed,
                "passkeys_removed": result.passkeys_removed,
                "sports_removed": result.sports_removed,
                "availability_removed": result.availability_removed,
                "region_removed": result.region_removed,
                "sessions_revoked": result.sessions_revoked,
            },
        )
        self._session.flush()
        return result

    def export_account(self, user_id: uuid.UUID) -> dict[str, Any]:
        user = self._session.get(User, user_id)
        if user is None:
            raise PrivacyUserNotFound
        profile = self._session.get(UserProfile, user_id)
        region = self._session.get(UserRegion, user_id)
        emails = list(
            self._session.scalars(
                select(UserEmail)
                .where(UserEmail.user_id == user_id)
                .order_by(UserEmail.created_at, UserEmail.id)
            )
        )
        phones = list(
            self._session.scalars(
                select(UserPhone)
                .where(UserPhone.user_id == user_id)
                .order_by(UserPhone.created_at, UserPhone.id)
            )
        )
        sports = list(
            self._session.execute(
                select(UserSportProfile, SportFormat, Sport)
                .join(SportFormat, SportFormat.id == UserSportProfile.format_id)
                .join(Sport, Sport.id == SportFormat.sport_id)
                .where(UserSportProfile.user_id == user_id)
                .order_by(Sport.name, SportFormat.name)
            )
        )
        availability = list(
            self._session.scalars(
                select(Availability)
                .where(Availability.user_id == user_id)
                .order_by(Availability.weekday, Availability.start_time)
            )
        )
        lobbies = list(
            self._session.execute(
                select(LobbyParticipant, Lobby)
                .join(Lobby, Lobby.id == LobbyParticipant.lobby_id)
                .where(LobbyParticipant.user_id == user_id)
                .order_by(Lobby.scheduled_start_at, Lobby.id)
            )
        )
        matches = list(
            self._session.execute(
                select(MatchParticipant, Match)
                .join(Match, Match.id == MatchParticipant.match_id)
                .where(MatchParticipant.user_id == user_id)
                .order_by(Match.scheduled_start_at, Match.id)
            )
        )
        bookings = list(
            self._session.execute(
                select(BookingParticipant, Booking)
                .join(Booking, Booking.id == BookingParticipant.booking_id)
                .where(BookingParticipant.user_id == user_id)
                .order_by(Booking.starts_at, Booking.id)
            )
        )
        payments = list(
            self._session.scalars(
                select(PurchasePayment)
                .where(PurchasePayment.user_id == user_id)
                .order_by(PurchasePayment.created_at, PurchasePayment.id)
            )
        )
        ticket_lots = list(
            self._session.scalars(
                select(TicketLot)
                .where(TicketLot.user_id == user_id)
                .order_by(TicketLot.created_at, TicketLot.id)
            )
        )
        ticket_ledger = list(
            self._session.scalars(
                select(TicketLedgerEntry)
                .where(TicketLedgerEntry.user_id == user_id)
                .order_by(TicketLedgerEntry.created_at, TicketLedgerEntry.id)
            )
        )

        return {
            "user_id": user.id,
            "status": user.status,
            "tag": user.tag,
            "created_at": user.created_at,
            "profile": (
                None
                if profile is None
                else {
                    "display_name": profile.display_name,
                    "bio": profile.bio,
                    "theme_id": profile.theme_id,
                }
            ),
            "emails": [
                {
                    "email": row.email_normalized,
                    "verified_at": row.verified_at,
                    "is_primary": row.is_primary,
                    "released_at": row.released_at,
                }
                for row in emails
            ],
            "phones": [
                {
                    "present": True,
                    "verified_at": row.verified_at,
                    "is_primary": row.is_primary,
                    "released_at": row.released_at,
                }
                for row in phones
            ],
            "region": (
                None
                if region is None
                else {
                    "source": region.source,
                    "cep": region.cep,
                    "city": region.city,
                    "state": region.state,
                    "radius_km": region.radius_km,
                    "updated_at": region.updated_at,
                }
            ),
            "sports": [
                {
                    "sport_id": sport.id,
                    "sport": sport.name,
                    "format_id": sport_format.id,
                    "format": sport_format.name,
                    "level": sport_profile.level,
                    "court_preference": sport_profile.court_preference,
                }
                for sport_profile, sport_format, sport in sports
            ],
            "availability": [
                {
                    "weekday": row.weekday,
                    "start_time": row.start_time,
                    "end_time": row.end_time,
                    "timezone": row.timezone,
                }
                for row in availability
            ],
            "history": {
                "lobbies": [
                    {
                        "id": lobby.id,
                        "status": lobby.status,
                        "scheduled_start_at": lobby.scheduled_start_at,
                    }
                    for _, lobby in lobbies
                ],
                "matches": [
                    {
                        "id": match.id,
                        "state": match.state,
                        "scheduled_start_at": match.scheduled_start_at,
                    }
                    for _, match in matches
                ],
                "bookings": [
                    {
                        "id": booking.id,
                        "status": booking.status,
                        "starts_at": booking.starts_at,
                        "ends_at": booking.ends_at,
                        "total_cents": booking.total_cents,
                    }
                    for _, booking in bookings
                ],
                "payments": [
                    {
                        "id": row.id,
                        "kind": row.kind,
                        "amount_cents": row.amount_cents,
                        "status": row.provider_status,
                        "created_at": row.created_at,
                    }
                    for row in payments
                ],
                "ticket_lots": [
                    {
                        "id": row.id,
                        "source": row.source,
                        "original_amount": row.original_amount,
                        "remaining": row.remaining,
                        "created_at": row.created_at,
                        "expires_at": row.expires_at,
                    }
                    for row in ticket_lots
                ],
                "ticket_ledger": [
                    {
                        "id": row.id,
                        "amount": row.amount,
                        "source": row.source,
                        "ref_type": row.ref_type,
                        "created_at": row.created_at,
                    }
                    for row in ticket_ledger
                ],
            },
        }


__all__ = [
    "AccountDataService",
    "DeletionResult",
    "InvalidConfirmation",
]
