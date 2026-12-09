"""Contrato OpenAPI da interface financeira (Fase 15 sobre o ledger em reais)."""

from __future__ import annotations

from app.main import create_app


def test_openapi_exposes_financial_contract() -> None:
    schema = create_app().openapi()
    paths = schema["paths"]
    assert "/api/v1/organizations/{organization_id}/financial/commission" in paths
    assert (
        "/api/v1/organizations/{organization_id}/financial/disputes/{dispute_id}/decision" in paths
    )

    schemas = schema["components"]["schemas"]
    receivable = set(schemas["ReceivableView"]["properties"])
    assert {
        "venue_price_cents",
        "fee_cents",
        "total_cents",
        "receipt_reference",
        "dispute_deadline",
        "reason",
        "timezone",
    } <= receivable

    statement = set(schemas["StatementEntryView"]["properties"])
    assert {"release_id", "venue_price_cents", "fee_cents", "total_cents"} <= statement

    ledger = set(schemas["LedgerView"]["properties"])
    assert {"release_id", "venue_price_cents", "fee_cents", "total_cents"} <= ledger

    booking = set(schemas["BookingFinancialResponse"]["properties"])
    assert {"pricing", "release", "dispute", "fiscal_document"} <= booking

    summary = set(schemas["OrganizationSummaryResponse"]["properties"])
    assert {"venue_price_cents", "reversed_cents", "failed_cents"} <= summary
    assert "joga_fee_cents" not in summary

    commission = schemas["CommissionResponse"]["properties"]
    assert {"rows", "totals"} <= set(commission)
    totals = set(schemas["CommissionTotalsView"]["properties"])
    assert {"bookings", "venue_price_cents", "total_cents"} <= totals
    assert "joga_fee_cents" not in totals

    platform_summary = set(schemas["PlatformOrganizationSummaryResponse"]["properties"])
    assert "joga_fee_cents" in platform_summary

    statement_page = set(schemas["StatementListResponse"]["properties"])
    assert {"has_more", "next_after_id", "prev_before_id", "offset", "total"} <= statement_page

    events_page = set(schemas["FinanceEventPage"]["properties"])
    assert {"has_more", "next_after_id", "prev_before_id", "offset", "total"} <= events_page

    overview_path = "/api/v1/admin/finance/overview"
    assert overview_path in paths
    overview = set(schemas["FinanceOverview"]["properties"])
    assert {"period", "generated_at", "metrics"} <= overview
    metric = set(schemas["FinanceMetric"]["properties"])
    assert {
        "key",
        "label",
        "value",
        "unit",
        "source",
        "available",
        "definition",
        "reason",
    } <= metric
    query_names = {item["name"] for item in paths[overview_path]["get"]["parameters"]}
    assert {"from", "to"} <= query_names
