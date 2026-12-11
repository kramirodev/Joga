"""Reembolso proporcional ao não usado, puro e atrás de flag (ADR 0079 §6)."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest

from app.core.config import Settings
from app.modules.catalog_v2.errors import CatalogV2Disabled, CatalogV2InvalidPayment
from app.modules.catalog_v2.refund import (
    REFUND_WINDOW_ZONE,
    refund_window_ends_at,
    season_pass_refund,
    subscription_no_use_refund,
    subscription_refund,
    within_refund_window,
)
from app.modules.catalog_v2.service import (
    calculate_season_pass_refund,
    calculate_subscription_no_use_refund,
    calculate_subscription_refund,
)


def test_assinatura_pix_desconta_apenas_o_custo_do_meio() -> None:
    result = subscription_refund(
        unused_tickets=10,
        paid_unit_cents=340,
        payment_method="pix",
    )
    assert result.gross_cents == 3_400
    assert result.rate_bps == 99
    assert result.fee_cents == 34
    assert result.net_cents == 3_366


def test_assinatura_cartao_1x_e_sem_uso_em_7_dias() -> None:
    result = subscription_refund(
        unused_tickets=20,
        paid_unit_cents=360,
        payment_method="card",
    )
    assert result.gross_cents == 7_200
    assert result.fee_cents == 359
    assert result.net_cents == 6_841

    sem_taxa = subscription_no_use_refund(
        paid_total_cents=6_800,
        payment_method="pix",
        psp_refunded_fee=False,
    )
    assert sem_taxa.fee_cents == 67
    assert sem_taxa.net_cents == 6_733

    com_taxa = subscription_no_use_refund(
        paid_total_cents=6_800,
        payment_method="pix",
        psp_refunded_fee=True,
    )
    assert com_taxa.fee_cents == 0
    assert com_taxa.net_cents == 6_800


def test_passe_exemplo_da_adr_1_mes_usado_e_6_tickets() -> None:
    result = season_pass_refund(
        months_unused=2,
        tickets_redeemed=6,
        payment_method="pix",
    )
    assert result.gross_cents == 2_833
    assert result.fee_cents == 28
    assert result.tickets_deduction_cents == 1_500
    assert result.net_cents == 1_305


def test_passe_sem_ingressos_usa_somente_o_tempo_nao_usado() -> None:
    # Regra de 2026-12-10: o Passe de Elite não inclui tickets. A base é o
    # tempo não usado, sem dedução por ingresso e sem divisão por quantidade.
    result = season_pass_refund(
        months_unused=2,
        tickets_redeemed=0,
        payment_method="pix",
    )
    assert result.gross_cents == 2_833
    assert result.fee_cents == 28
    assert result.tickets_deduction_cents == 0
    assert result.net_cents == 2_805


def test_passe_3x_usa_905_bps() -> None:
    result = season_pass_refund(
        months_unused=2,
        tickets_redeemed=0,
        payment_method="card",
        installments=3,
    )
    assert result.rate_bps == 905
    assert result.fee_cents == 256
    assert result.net_cents == 2_577


def test_passe_12_tickets_resgatados_zera_o_reembolso() -> None:
    result = season_pass_refund(
        months_unused=2,
        tickets_redeemed=12,
        payment_method="pix",
    )
    assert result.net_cents == 0


@pytest.mark.parametrize(
    ("months_unused", "tickets_redeemed"),
    [(0, 0), (0, 12), (1, 0), (1, 12), (3, 0), (3, 12)],
)
def test_reembolso_nunca_e_negativo(months_unused: int, tickets_redeemed: int) -> None:
    result = season_pass_refund(
        months_unused=months_unused,
        tickets_redeemed=tickets_redeemed,
        payment_method="card",
        installments=1,
    )
    assert result.net_cents >= 0


def test_casos_limite_invalidos() -> None:
    with pytest.raises(ValueError):
        season_pass_refund(
            months_unused=4,
            tickets_redeemed=0,
            payment_method="pix",
        )
    with pytest.raises(ValueError):
        season_pass_refund(
            months_unused=1,
            tickets_redeemed=-1,
            payment_method="pix",
        )
    with pytest.raises(CatalogV2InvalidPayment, match="6x"):
        season_pass_refund(
            months_unused=1,
            tickets_redeemed=0,
            payment_method="card",
            installments=6,
        )
    with pytest.raises(CatalogV2InvalidPayment, match="assinatura"):
        subscription_refund(
            unused_tickets=1,
            paid_unit_cents=340,
            payment_method="card",
            installments=3,
        )


def test_flag_desligada_bloqueia_reembolso() -> None:
    settings = Settings(catalog_v2_enabled=False)
    with pytest.raises(CatalogV2Disabled):
        calculate_subscription_refund(
            settings,
            unused_tickets=1,
            paid_unit_cents=340,
            payment_method="pix",
        )
    with pytest.raises(CatalogV2Disabled):
        calculate_subscription_no_use_refund(
            settings,
            paid_total_cents=6_800,
            payment_method="pix",
        )
    with pytest.raises(CatalogV2Disabled):
        calculate_season_pass_refund(
            settings,
            months_unused=2,
            tickets_redeemed=0,
            payment_method="pix",
        )


def test_flag_ligada_libera_reembolso() -> None:
    settings = Settings(catalog_v2_enabled=True)
    result = calculate_season_pass_refund(
        settings,
        months_unused=2,
        tickets_redeemed=6,
        payment_method="pix",
    )
    assert result.net_cents == 1_305

    assert (
        calculate_subscription_refund(
            settings,
            unused_tickets=10,
            paid_unit_cents=340,
            payment_method="pix",
        ).net_cents
        == 3_366
    )


# 2026-11-27 é sexta-feira; 2026-11-28 é sábado; 2026-11-23 é segunda-feira.
FRIDAY_PAID = datetime(2026, 11, 27, 15, 0, tzinfo=UTC)
MONDAY_PAID = datetime(2026, 11, 23, 9, 30, tzinfo=UTC)
SATURDAY_PAID = datetime(2026, 11, 28, 10, 0, tzinfo=UTC)


def test_janela_termina_no_fim_do_setimo_dia_util_em_brasilia() -> None:
    # sexta 27/11: seg 30 = 1, ter 01/12 = 2 ... ter 08/12 = 7.
    assert refund_window_ends_at(FRIDAY_PAID) == datetime(
        2026, 12, 8, 23, 59, 59, 999999, tzinfo=REFUND_WINDOW_ZONE
    )
    # segunda 23/11: ter 24 = 1 ... qua 02/12 = 7.
    assert refund_window_ends_at(MONDAY_PAID) == datetime(
        2026, 12, 2, 23, 59, 59, 999999, tzinfo=REFUND_WINDOW_ZONE
    )


def test_pagamento_na_sexta_pedido_na_segunda_e_um_dia_util() -> None:
    monday = datetime(2026, 11, 30, 8, 0, tzinfo=UTC)
    assert within_refund_window(FRIDAY_PAID, monday) is True
    assert within_refund_window(FRIDAY_PAID, FRIDAY_PAID) is True


def test_exatamente_no_setimo_dia_util_aceito_e_oitavo_recusado() -> None:
    window_end = refund_window_ends_at(MONDAY_PAID)
    assert within_refund_window(MONDAY_PAID, window_end) is True
    eighth_day = datetime(2026, 12, 3, 0, 0, tzinfo=REFUND_WINDOW_ZONE)
    assert within_refund_window(MONDAY_PAID, eighth_day) is False


def test_fim_de_semana_nao_conta() -> None:
    # Sábado e domingo não avançam a contagem: o limite é terça, não domingo.
    window_end = refund_window_ends_at(FRIDAY_PAID)
    assert window_end.weekday() == 1
    paid_date = FRIDAY_PAID.astimezone(REFUND_WINDOW_ZONE).date()
    assert (window_end.date() - paid_date).days == 11
    assert within_refund_window(FRIDAY_PAID, datetime(2026, 12, 6, 12, 0, tzinfo=UTC)) is True


def test_pagamento_no_fim_de_semana_comeca_a_contar_na_segunda() -> None:
    assert refund_window_ends_at(SATURDAY_PAID) == datetime(
        2026, 12, 8, 23, 59, 59, 999999, tzinfo=REFUND_WINDOW_ZONE
    )
    assert (
        within_refund_window(SATURDAY_PAID, datetime(2026, 12, 8, 23, 0, tzinfo=REFUND_WINDOW_ZONE))
        is True
    )
    assert (
        within_refund_window(SATURDAY_PAID, datetime(2026, 12, 9, 0, 0, tzinfo=REFUND_WINDOW_ZONE))
        is False
    )


def test_pagamento_as_23h_de_brasilia_usa_o_dia_local_e_nao_o_utc() -> None:
    # 23h de sexta em BRT já é sábado em UTC; a contagem precisa partir de sexta.
    paid_at = datetime(2026, 11, 27, 23, 0, tzinfo=REFUND_WINDOW_ZONE)
    assert paid_at.astimezone(UTC).date() == date(2026, 11, 28)
    assert paid_at.astimezone(UTC).hour == 2
    assert refund_window_ends_at(paid_at) == datetime(
        2026, 12, 8, 23, 59, 59, 999999, tzinfo=REFUND_WINDOW_ZONE
    )

    # 23:30 BRT do 7º dia = 02:30 UTC do dia 9. A regra em UTC já teria expirado.
    assert within_refund_window(paid_at, datetime(2026, 12, 9, 2, 30, tzinfo=UTC)) is True
    assert (
        within_refund_window(paid_at, datetime(2026, 12, 9, 0, 0, 1, tzinfo=REFUND_WINDOW_ZONE))
        is False
    )


def test_data_sem_timezone_e_tratada_como_utc() -> None:
    naive = FRIDAY_PAID.replace(tzinfo=None)
    assert refund_window_ends_at(naive) == refund_window_ends_at(FRIDAY_PAID)
