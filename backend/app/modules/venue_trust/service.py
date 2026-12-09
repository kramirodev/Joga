"""Serviço do índice de confiabilidade comercial da quadra (ADR 0090).

Grava eventos idempotentes por ``ref``, mantém a conta materializada por quadra
e expõe a leitura usada só pelo admin. Os hooks chamados pelos fluxos de
reserva e de agenda passam por aqui; nenhum cliente HTTP escreve evento.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.bookings.models import Booking
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.venue_trust.aggregation import (
    SpaceTrustSample,
    VenueTrustScore,
    aggregate_venue_trust,
)
from app.modules.venue_trust.models import VenueTrustAccount, VenueTrustEvent
from app.modules.venue_trust.scoring import (
    ALGORITHM_VERSION,
    AVAILABILITY_FAILURE,
    BASE_SCORE,
    BOOKING_COMPLETED_CLEAN,
    BOOKING_REF_SUFFIXES,
    CONTEST_UPHELD,
    EVENT_DELTAS,
    MIN_QUALIFYING_EVENTS,
    NEGATIVE_EVENT_TYPES,
    ScoringEvent,
    VenueScore,
    score_for_venue,
)
from app.modules.venues.models import VenueSpace

BOOKING_STATUSES_ON_SPACE = frozenset(
    {"REQUESTED", "HOLD_CONFIRMED", "PAYMENT_PENDING", "SUBSTITUTING", "CONFIRMED"}
)


class VenueTrustError(Exception):
    """Erro base do índice de confiabilidade da quadra."""


class VenueSpaceNotFound(VenueTrustError):
    """Quadra inexistente."""


class VenueTrustEventNotFound(VenueTrustError):
    """Evento do índice inexistente."""


class VenueTrustInvalid(VenueTrustError):
    """Tipo de evento, referência ou motivo inválido."""


@dataclass(frozen=True)
class VenueTrustSnapshot:
    """Leitura administrativa: score atual e página de eventos."""

    venue_space_id: uuid.UUID
    score: float
    qualifying_events: int
    status: str
    algorithm_version: str
    computed_at: datetime
    events: list[VenueTrustEvent]
    total_events: int


def _scoring_event(event: VenueTrustEvent) -> ScoringEvent:
    return ScoringEvent(
        ref=event.ref,
        event_type=event.event_type,
        effective_delta=event.effective_delta,
        occurred_at=event.occurred_at,
        reversed=event.reversed_at is not None,
        booking_id=event.booking_id,
    )


class VenueTrustService:
    """Eventos append-only e score derivado por ``venue_space_id``."""

    def __init__(self, session: Session) -> None:
        self.session = session

    # -- gravação -----------------------------------------------------------

    def record_event(
        self,
        *,
        venue_space_id: uuid.UUID,
        organization_id: uuid.UUID,
        event_type: str,
        booking_id: uuid.UUID | None = None,
        ref: str | None = None,
        occurred_at: datetime | None = None,
        source: str = "system",
        details: dict[str, Any] | None = None,
        reversal_of_event_id: uuid.UUID | None = None,
        decided_by_operator_id: uuid.UUID | None = None,
    ) -> VenueTrustEvent | None:
        """Grava um evento novo; devolve ``None`` quando a ``ref`` já existe.

        A ``ref`` é a autoridade de idempotência: reprocessar a mesma transição
        não cria segundo evento nem aplica o delta duas vezes.
        """

        if event_type not in EVENT_DELTAS:
            raise VenueTrustInvalid("evento de confiabilidade desconhecido")
        if source not in {"system", "support"}:
            raise VenueTrustInvalid("origem inválida")
        if ref is None:
            if booking_id is None:
                raise VenueTrustInvalid("evento sem reserva e sem referência")
            suffix = BOOKING_REF_SUFFIXES.get(event_type)
            if suffix is None:
                raise VenueTrustInvalid("evento sem sufixo de referência")
            ref = f"booking:{booking_id}:{suffix}"
        if len(ref) > 120:
            raise VenueTrustInvalid("referência longa demais")

        existing = self.session.scalar(select(VenueTrustEvent.id).where(VenueTrustEvent.ref == ref))
        if existing is not None:
            return None

        base_delta = EVENT_DELTAS[event_type]
        event = VenueTrustEvent(
            venue_space_id=venue_space_id,
            organization_id=organization_id,
            booking_id=booking_id,
            event_type=event_type,
            base_delta=base_delta,
            multiplier=1.0,
            effective_delta=float(base_delta),
            ref=ref,
            occurred_at=ensure_utc(occurred_at or utcnow()),
            details=details,
            source=source,
            reversal_of_event_id=reversal_of_event_id,
            decided_by_operator_id=decided_by_operator_id,
        )
        try:
            with self.session.begin_nested():
                self.session.add(event)
                self.session.flush()
        except IntegrityError:
            return None
        self.rebuild(venue_space_id)
        return event

    def record_booking_event(
        self,
        booking: Booking,
        event_type: str,
        *,
        occurred_at: datetime | None = None,
        details: dict[str, Any] | None = None,
    ) -> VenueTrustEvent | None:
        """Hook comum dos fluxos de reserva; a ``ref`` deriva do booking."""

        return self.record_event(
            venue_space_id=booking.venue_space_id,
            organization_id=booking.organization_id,
            event_type=event_type,
            booking_id=booking.id,
            occurred_at=occurred_at,
            details=details,
        )

    def record_clean_completion(
        self,
        booking: Booking,
        *,
        occurred_at: datetime | None = None,
    ) -> VenueTrustEvent | None:
        """Conclusão sem incidente: só quando a reserva não tem evento negativo.

        Definição operacional mínima ([C]); a definição completa de "sem
        incidente" é [PROPOSED] na §9 da ADR.
        """

        if self.has_negative_event(booking.id):
            return None
        return self.record_booking_event(
            booking,
            BOOKING_COMPLETED_CLEAN,
            occurred_at=occurred_at,
        )

    def record_blackout_impact(
        self,
        venue_space_id: uuid.UUID,
        *,
        starts_at: datetime,
        ends_at: datetime,
        occurred_at: datetime | None = None,
    ) -> list[VenueTrustEvent]:
        """Bloqueio de agenda que atinge reserva concreta conta como falha.

        Bloqueio sem reserva sobreposta não gera evento (antiabuso §2.9). A
        ``ref`` por reserva garante um único evento por reserva mesmo com vários
        bloqueios sobrepostos.
        """

        moment = ensure_utc(occurred_at or utcnow())
        bookings = list(
            self.session.scalars(
                select(Booking).where(
                    Booking.venue_space_id == venue_space_id,
                    Booking.status.in_(BOOKING_STATUSES_ON_SPACE),
                    Booking.starts_at < ensure_utc(ends_at),
                    Booking.ends_at > ensure_utc(starts_at),
                )
            ).all()
        )
        events: list[VenueTrustEvent] = []
        for booking in bookings:
            event = self.record_booking_event(
                booking,
                AVAILABILITY_FAILURE,
                occurred_at=moment,
                details={"source": "venue_blackout"},
            )
            if event is not None:
                events.append(event)
        return events

    def reverse_event(
        self,
        event_id: uuid.UUID,
        *,
        operator_id: uuid.UUID,
        reason: str,
        occurred_at: datetime | None = None,
    ) -> VenueTrustEvent | None:
        """Contestação procedente: reverte o original e aplica +2 como novo evento.

        O histórico não é apagado. Repetir a contestação devolve o evento já
        registrado, sem aplicar o ajuste outra vez.
        """

        event = self.session.get(VenueTrustEvent, event_id, with_for_update=True)
        if event is None:
            raise VenueTrustEventNotFound
        cleaned = " ".join(reason.split())
        if not cleaned or len(cleaned) > 200:
            raise VenueTrustInvalid("motivo da reversão inválido")
        moment = ensure_utc(occurred_at or utcnow())

        if event.reversed_at is not None:
            return self.session.scalar(
                select(VenueTrustEvent).where(
                    VenueTrustEvent.reversal_of_event_id == event.id,
                    VenueTrustEvent.event_type == CONTEST_UPHELD,
                )
            )

        reversal = self.record_event(
            venue_space_id=event.venue_space_id,
            organization_id=event.organization_id,
            event_type=CONTEST_UPHELD,
            ref=f"trust_event:{event.id}:upheld",
            occurred_at=moment,
            source="support",
            details={"reversed_event_type": event.event_type},
            reversal_of_event_id=event.id,
            decided_by_operator_id=operator_id,
        )
        if reversal is None:
            return self.session.scalar(
                select(VenueTrustEvent).where(
                    VenueTrustEvent.reversal_of_event_id == event.id,
                    VenueTrustEvent.event_type == CONTEST_UPHELD,
                )
            )
        event.reversed_at = moment
        event.reversal_reason = cleaned
        event.decided_by_operator_id = operator_id
        self.rebuild(event.venue_space_id, now=moment)
        return reversal

    # -- cálculo e leitura --------------------------------------------------

    def rebuild(
        self,
        venue_space_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> VenueTrustAccount:
        """Recalcula e materializa a conta a partir dos eventos da quadra."""

        moment = ensure_utc(now or utcnow())
        score = self.score_for_space(venue_space_id, now=moment)
        account = self.session.get(VenueTrustAccount, venue_space_id, with_for_update=True)
        if account is None:
            account = VenueTrustAccount(venue_space_id=venue_space_id, computed_at=moment)
            try:
                with self.session.begin_nested():
                    self.session.add(account)
                    self.session.flush()
            except IntegrityError:
                account = self.session.get(VenueTrustAccount, venue_space_id, with_for_update=True)
                if account is None:
                    raise
        account.score = score.score
        account.qualifying_events = score.qualifying_events
        account.status = score.status
        account.algorithm_version = score.algorithm_version
        account.computed_at = moment
        self.session.flush()
        return account

    def score_for_space(
        self,
        venue_space_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> VenueScore:
        """Score calculado na hora, sem gravar nada (fonte é o evento)."""

        events = self._scoring_events(venue_space_id)
        return score_for_venue(events, ensure_utc(now or utcnow()))

    def space_scores(self, space_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, float]:
        """Score atual das quadras pedidas, lido da conta derivada.

        A conta é cache reconstruível do evento; esta leitura não grava nem
        recalcula nada e ignora contas de outra versão da régua.
        """

        ids = tuple(dict.fromkeys(space_ids))
        if not ids:
            return {}
        rows = self.session.execute(
            select(VenueTrustAccount.venue_space_id, VenueTrustAccount.score).where(
                VenueTrustAccount.venue_space_id.in_(ids),
                VenueTrustAccount.algorithm_version == ALGORITHM_VERSION,
            )
        ).all()
        return {space_id: float(score) for space_id, score in rows}

    def venue_scores(
        self,
        venue_ids: Iterable[uuid.UUID],
    ) -> dict[uuid.UUID, VenueTrustScore]:
        """Score derivado dos estabelecimentos pedidos (§2.4 e §5.3).

        A fonte é a conta da quadra; o estabelecimento é média ponderada por
        eventos com *shrinkage* para a média da rede. Não existe tabela de score
        por estabelecimento nem escrita: o valor é calculado na leitura.
        """

        ids = tuple(dict.fromkeys(venue_ids))
        if not ids:
            return {}
        network = self._network_score()
        samples: dict[uuid.UUID, list[SpaceTrustSample]] = {venue_id: [] for venue_id in ids}
        rows = self.session.execute(
            select(
                VenueSpace.organization_venue_id,
                VenueTrustAccount.venue_space_id,
                VenueTrustAccount.score,
                VenueTrustAccount.qualifying_events,
            )
            .join(
                VenueTrustAccount,
                VenueTrustAccount.venue_space_id == VenueSpace.id,
            )
            .where(
                VenueSpace.organization_venue_id.in_(ids),
                VenueTrustAccount.algorithm_version == ALGORITHM_VERSION,
            )
        ).all()
        for venue_id, space_id, score, qualifying_events in rows:
            samples[venue_id].append(
                SpaceTrustSample(
                    space_id=space_id,
                    score=float(score),
                    qualifying_events=int(qualifying_events),
                )
            )
        return {
            venue_id: aggregate_venue_trust(
                samples[venue_id],
                network_score=network,
            )
            for venue_id in ids
        }

    def _network_score(self) -> float:
        """Média das quadras com amostra suficiente; ``BASE_SCORE`` sem rede."""

        value = self.session.scalar(
            select(func.avg(VenueTrustAccount.score)).where(
                VenueTrustAccount.qualifying_events >= MIN_QUALIFYING_EVENTS,
                VenueTrustAccount.algorithm_version == ALGORITHM_VERSION,
            )
        )
        return float(value) if value is not None else BASE_SCORE

    def snapshot(
        self,
        venue_space_id: uuid.UUID,
        *,
        now: datetime | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> VenueTrustSnapshot:
        """Leitura administrativa: score atual e eventos paginados."""

        if self.session.get(VenueSpace, venue_space_id) is None:
            raise VenueSpaceNotFound
        moment = ensure_utc(now or utcnow())
        score = self.score_for_space(venue_space_id, now=moment)
        events, total = self.list_events(
            venue_space_id,
            page=page,
            page_size=page_size,
        )
        return VenueTrustSnapshot(
            venue_space_id=venue_space_id,
            score=score.score,
            qualifying_events=score.qualifying_events,
            status=score.status,
            algorithm_version=score.algorithm_version,
            computed_at=moment,
            events=events,
            total_events=total,
        )

    def list_events(
        self,
        venue_space_id: uuid.UUID,
        *,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[VenueTrustEvent], int]:
        total = int(
            self.session.scalar(
                select(func.count())
                .select_from(VenueTrustEvent)
                .where(VenueTrustEvent.venue_space_id == venue_space_id)
            )
            or 0
        )
        rows = list(
            self.session.scalars(
                select(VenueTrustEvent)
                .where(VenueTrustEvent.venue_space_id == venue_space_id)
                .order_by(
                    VenueTrustEvent.occurred_at.desc(),
                    VenueTrustEvent.created_at.desc(),
                    VenueTrustEvent.id.desc(),
                )
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
        )
        return rows, total

    def has_negative_event(self, booking_id: uuid.UUID) -> bool:
        found = self.session.scalar(
            select(VenueTrustEvent.id)
            .where(
                VenueTrustEvent.booking_id == booking_id,
                VenueTrustEvent.event_type.in_(tuple(NEGATIVE_EVENT_TYPES)),
                VenueTrustEvent.reversed_at.is_(None),
            )
            .limit(1)
        )
        return found is not None

    def _scoring_events(self, venue_space_id: uuid.UUID) -> list[ScoringEvent]:
        rows = self.session.scalars(
            select(VenueTrustEvent).where(VenueTrustEvent.venue_space_id == venue_space_id)
        ).all()
        return [_scoring_event(event) for event in rows]


__all__ = [
    "BOOKING_STATUSES_ON_SPACE",
    "VenueSpaceNotFound",
    "VenueTrustError",
    "VenueTrustEventNotFound",
    "VenueTrustInvalid",
    "VenueTrustService",
    "VenueTrustSnapshot",
]
