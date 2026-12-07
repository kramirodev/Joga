"""Cálculo puro da cota solidária (ADR 0083 §2.2)."""

from __future__ import annotations

from uuid import UUID

from app.modules.closed_lobbies.share_offers import (
    ShareOfferInput,
    apply_share_offer,
    recompute_share_allocation,
    requested_tickets,
)

A = UUID(int=1)
B = UUID(int=2)
C = UUID(int=3)
D = UUID(int=4)
OWNER = UUID(int=10)


def _offer(index: int, sponsor: UUID, percent: int) -> ShareOfferInput:
    return ShareOfferInput(
        offer_id=UUID(int=100 + index),
        sponsor_id=sponsor,
        requested_percent=percent,
    )


def test_adr_example_120_tickets_all_split() -> None:
    base = {A: 30, B: 30, C: 30, D: 30}

    first = recompute_share_allocation(120, base, [_offer(1, A, 20)])
    assert first.final_shares == {A: 54, B: 22, C: 22, D: 22}
    assert first.discounts == {A: 0, B: 8, C: 8, D: 8}
    assert first.sponsored[A] == 24
    assert first.sponsor_percent(A) == 20

    both = recompute_share_allocation(120, base, [_offer(1, A, 20), _offer(2, B, 10)])
    assert both.final_shares == {A: 50, B: 34, C: 18, D: 18}
    assert sum(both.final_shares.values()) == 120
    assert both.discounts == {A: 4, B: 8, C: 12, D: 12}
    assert both.sponsored[A] == 24
    assert both.sponsored[B] == 12
    assert both.sponsor_percent(A) == 20
    assert both.sponsor_percent(B) == 10
    assert [item.offer_id for item in both.outcomes] == [
        UUID(int=101),
        UUID(int=102),
    ]


def test_all_split_rounding_never_loses_or_creates_tickets() -> None:
    base = {OWNER: 34, B: 33, C: 33}

    allocation = recompute_share_allocation(100, base, [_offer(1, OWNER, 5)])

    assert sum(allocation.final_shares.values()) == 100
    assert all(value >= 0 for value in allocation.final_shares.values())
    assert allocation.final_shares[OWNER] == 39
    assert sum(allocation.discounts.values()) == 5


def test_owner_100_non_owner_offer_discounts_owner() -> None:
    base = {OWNER: 120, B: 0, C: 0, D: 0}

    allocation = recompute_share_allocation(120, base, [_offer(1, B, 10)])

    assert allocation.final_shares == {OWNER: 108, B: 12, C: 0, D: 0}
    assert allocation.discounts[OWNER] == 12
    assert allocation.sponsored[B] == 12


def test_owner_100_owner_offer_without_other_quota_has_no_effect() -> None:
    base = {OWNER: 120, B: 0, C: 0, D: 0}

    allocation = recompute_share_allocation(120, base, [_offer(1, OWNER, 50)])

    assert allocation.final_shares == {OWNER: 120, B: 0, C: 0, D: 0}
    assert allocation.sponsored[OWNER] == 0
    assert allocation.outcomes[0].effective_tickets == 0


def test_owner_50_owner_offer_discounts_others_proportionally() -> None:
    base = {OWNER: 60, B: 20, C: 20, D: 20}

    allocation = recompute_share_allocation(120, base, [_offer(1, OWNER, 10)])

    assert allocation.final_shares == {OWNER: 72, B: 16, C: 16, D: 16}
    assert sum(allocation.final_shares.values()) == 120


def test_owner_50_non_owner_offer_hits_owner_and_peers() -> None:
    base = {OWNER: 60, B: 20, C: 20, D: 20}

    allocation = recompute_share_allocation(120, base, [_offer(1, B, 10)])

    assert sum(allocation.final_shares.values()) == 120
    assert allocation.final_shares[B] == 32
    assert all(value >= 0 for value in allocation.final_shares.values())
    assert set(allocation.final_shares) == {OWNER, B, C, D}


def test_offer_is_capped_at_remaining_others_quota() -> None:
    base = {A: 30, B: 30, C: 30, D: 30}
    offers = [_offer(1, A, 20), _offer(2, A, 100)]

    allocation = recompute_share_allocation(120, base, offers)

    capped = allocation.outcomes[-1]
    assert capped.effective_tickets == 66
    assert capped.effective_percent == 55
    assert capped.capped is True
    assert allocation.final_shares == {A: 120, B: 0, C: 0, D: 0}
    assert sum(allocation.final_shares.values()) == 120


def test_later_offer_that_zeroes_previous_sponsor_voids_it() -> None:
    base = {A: 30, B: 30, C: 30, D: 30}
    first = _offer(1, A, 20)
    second = _offer(2, B, 100)

    allocation = recompute_share_allocation(120, base, [first, second])

    assert allocation.final_shares == {A: 0, B: 120, C: 0, D: 0}
    assert sum(allocation.final_shares.values()) == 120
    assert allocation.voided_offer_ids == frozenset({first.offer_id})
    assert [item.offer_id for item in allocation.outcomes] == [second.offer_id]
    assert allocation.sponsored[A] == 0
    assert allocation.sponsored[B] == 90


def test_withdrawal_restores_previous_allocation() -> None:
    base = {A: 30, B: 30, C: 30, D: 30}
    a_offer = _offer(1, A, 20)
    b_offer = _offer(2, B, 10)

    before = recompute_share_allocation(120, base, [a_offer, b_offer])
    after = recompute_share_allocation(120, base, [a_offer])

    assert before.final_shares == {A: 50, B: 34, C: 18, D: 18}
    assert after.final_shares == {A: 54, B: 22, C: 22, D: 22}


def test_new_composition_reapplies_offers_on_base() -> None:
    # Substituto/kick: três pessoas na quadra de 120, base 40 cada.
    base = {A: 40, B: 40, C: 40}

    allocation = recompute_share_allocation(120, base, [_offer(1, A, 20)])

    assert allocation.final_shares == {A: 64, B: 28, C: 28}
    assert sum(allocation.final_shares.values()) == 120


def test_apply_offer_caps_and_keeps_total() -> None:
    base = {A: 30, B: 30, C: 30}
    current = {A: 110, B: 5, C: 5}

    after, discounts, effective = apply_share_offer(120, base, current, A, 100)

    assert effective == 10
    assert sum(after.values()) == 120
    assert after[B] == 0
    assert after[C] == 0
    assert discounts == {B: 5, C: 5}


def test_requested_tickets_rounds_half_up() -> None:
    assert requested_tickets(120, 20) == 24
    assert requested_tickets(10, 5) == 1
    assert requested_tickets(0, 50) == 0
