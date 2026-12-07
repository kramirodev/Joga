"""Cálculo puro da cota solidária em lobby fechado (ADR 0083 §2.2).

Este módulo não conhece banco, tickets nem HTTP: recebe as cotas base do
rateio 2B2 e a sequência de ofertas ativas e devolve as cotas finais. Manter a
aritmética isolada permite testar o exemplo da ADR sem transação, mantendo a
ordem de aplicação e o fechamento do total em tickets inteiros.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from uuid import UUID


@dataclass(frozen=True, slots=True)
class ShareOfferInput:
    """Oferta persistida que participa do recálculo, em ordem de criação."""

    offer_id: UUID
    sponsor_id: UUID
    requested_percent: int
    status: str = "ACTIVE"


@dataclass(frozen=True, slots=True)
class ShareOfferOutcome:
    """Resultado efetivo de uma oferta depois do cap e dos descontos."""

    offer_id: UUID
    sponsor_id: UUID
    requested_percent: int
    effective_tickets: int
    effective_percent: int
    capped: bool


@dataclass(frozen=True, slots=True)
class ShareAllocation:
    """Cotas base e finais depois de todas as ofertas ativas."""

    total_tickets: int
    base_shares: dict[UUID, int]
    final_shares: dict[UUID, int]
    discounts: dict[UUID, int]
    sponsored: dict[UUID, int]
    outcomes: tuple[ShareOfferOutcome, ...] = field(default_factory=tuple)
    voided_offer_ids: frozenset[UUID] = frozenset()

    def sponsor_percent(self, user_id: UUID) -> int:
        """Percentual efetivo patrocinado, arredondado para baixo."""

        if self.total_tickets <= 0:
            return 0
        return self.sponsored.get(user_id, 0) * 100 // self.total_tickets


def requested_tickets(total_tickets: int, percent: int) -> int:
    """Valor em tickets de um percentual sobre o custo total, sem exceder 100%.

    Arredonda meio para cima em tickets inteiros: 5% de uma quadra de 10
    tickets vale 1, não 0. O exemplo da ADR (120 × 20% = 24) é exato.
    """

    if total_tickets <= 0 or percent <= 0:
        return 0
    return (total_tickets * percent + 50) // 100


def apply_share_offer(
    total_tickets: int,
    base_shares: Mapping[UUID, int],
    current_shares: Mapping[UUID, int],
    sponsor_id: UUID,
    percent: int,
) -> tuple[dict[UUID, int], dict[UUID, int], int]:
    """Aplica uma oferta sobre as cotas correntes.

    Devolve ``(novas_cotas, descontos_por_participante, tickets_efetivos)``.
    A oferta sobe a cota do patrocinador, abate os demais na proporção da cota
    base e, quando um desconto esbarra na cota corrente, redistribui a sobra
    entre quem ainda tem cota. A soma das cotas nunca muda.
    """

    current = {user_id: max(0, int(value)) for user_id, value in current_shares.items()}
    for user_id in base_shares:
        current.setdefault(user_id, 0)
    current.setdefault(sponsor_id, 0)

    requested = requested_tickets(total_tickets, percent)
    others = [user_id for user_id in current if user_id != sponsor_id]
    cap = sum(current[user_id] for user_id in others)
    effective = min(requested, cap)
    discounts = {user_id: 0 for user_id in others}
    if effective <= 0:
        return current, discounts, 0

    current[sponsor_id] += effective
    weights = {user_id: max(0, int(base_shares.get(user_id, 0))) for user_id in others}
    if sum(weights.values()) <= 0:
        # Sem cota base alheia (ex.: OWNER_100), o peso passa a ser a cota
        # corrente; se todas forem zero, a oferta já teria cap zero.
        weights = {user_id: current[user_id] for user_id in others}

    applied = _distribute_discount(effective, others, weights, current)
    for user_id, amount in applied.items():
        current[user_id] -= amount
        discounts[user_id] = amount
    return current, discounts, effective


def recompute_share_allocation(
    total_tickets: int,
    base_shares: Mapping[UUID, int],
    offers: list[ShareOfferInput],
) -> ShareAllocation:
    """Reaplica as ofertas ativas em ordem de criação.

    Cada oferta enxerga as cotas correntes da anterior. Se uma oferta posterior
    zerar a cota de um patrocinador anterior, as ofertas desse patrocinador são
    anuladas e a sequência é recalculada sem elas, sem alterar a ordem das
    demais. O resultado é determinístico e a soma final é o custo total.
    """

    base = {user_id: max(0, int(value)) for user_id, value in base_shares.items()}
    for offer in offers:
        base.setdefault(offer.sponsor_id, 0)
    active = [offer for offer in offers if offer.status == "ACTIVE"]
    voided: set[UUID] = set()

    while True:
        current = dict(base)
        discounts = {user_id: 0 for user_id in base}
        sponsored = {user_id: 0 for user_id in base}
        applied: list[ShareOfferOutcome] = []
        restart = False

        for offer in active:
            if offer.offer_id in voided:
                continue
            trial, given, effective = apply_share_offer(
                total_tickets,
                base,
                current,
                offer.sponsor_id,
                offer.requested_percent,
            )
            if effective > 0:
                zeroed_sponsors = {
                    item.sponsor_id for item in applied if trial.get(item.sponsor_id, 0) == 0
                }
                if zeroed_sponsors:
                    voided.update(
                        item.offer_id for item in applied if item.sponsor_id in zeroed_sponsors
                    )
                    active = [item for item in active if item.offer_id not in voided]
                    restart = True
                    break

            current = trial
            for user_id, amount in given.items():
                discounts[user_id] = discounts.get(user_id, 0) + amount
            sponsored[offer.sponsor_id] = sponsored.get(offer.sponsor_id, 0) + effective
            applied.append(
                ShareOfferOutcome(
                    offer_id=offer.offer_id,
                    sponsor_id=offer.sponsor_id,
                    requested_percent=offer.requested_percent,
                    effective_tickets=effective,
                    effective_percent=(
                        effective * 100 // total_tickets if total_tickets > 0 else 0
                    ),
                    capped=effective < requested_tickets(total_tickets, offer.requested_percent),
                )
            )

        if not restart:
            break

    return ShareAllocation(
        total_tickets=max(0, total_tickets),
        base_shares=base,
        final_shares=current,
        discounts=discounts,
        sponsored=sponsored,
        outcomes=tuple(applied),
        voided_offer_ids=frozenset(voided),
    )


def _distribute_discount(
    amount: int,
    recipients: list[UUID],
    weights: Mapping[UUID, int],
    current: Mapping[UUID, int],
) -> dict[UUID, int]:
    """Divide ``amount`` sem deixar cota negativa e sem perder tickets.

    A primeira passada usa a proporção da cota base; quem esbarra na própria
    cota corrente é limitado e a sobra volta para os demais, repetidamente.
    Sobras de arredondamento em tickets inteiros são atribuídas ao maior peso
    ainda com espaço, fechando exatamente ``amount``.
    """

    discounts = {user_id: 0 for user_id in recipients}
    capacity = {user_id: max(0, current[user_id]) for user_id in recipients}
    remaining = max(0, amount)
    active = [user_id for user_id in recipients if capacity[user_id] > 0]

    while remaining > 0 and active:
        total_weight = sum(max(0, weights.get(user_id, 0)) for user_id in active)
        if total_weight <= 0:
            break
        assigned = 0
        for user_id in active:
            share = remaining * max(0, weights.get(user_id, 0)) // total_weight
            room = capacity[user_id] - discounts[user_id]
            give = min(share, room)
            if give > 0:
                discounts[user_id] += give
                assigned += give
        if assigned == 0:
            candidates = [
                user_id for user_id in active if capacity[user_id] - discounts[user_id] > 0
            ]
            if not candidates:
                break
            target = max(
                candidates,
                key=lambda user_id: (
                    max(0, weights.get(user_id, 0)),
                    capacity[user_id] - discounts[user_id],
                ),
            )
            discounts[target] += 1
            assigned = 1
        remaining -= assigned
        active = [user_id for user_id in active if discounts[user_id] < capacity[user_id]]

    return discounts
