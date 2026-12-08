"""Visibilidade da taxa da plataforma e CSV mensal do financeiro (Q-13)."""

from __future__ import annotations

import csv
import io
from collections.abc import Iterator
from datetime import UTC

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.payments import MONTHLY_EXPORT_COLUMNS
from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.identity.models import AuditLog
from app.modules.ledger.models import LedgerTransaction
from tests.helpers_results import make_token, make_user
from tests.test_bookings_api import api_client, bearer, setup_booking
from tests.test_financials import complete_booking


def _owner_headers(context: dict) -> dict[str, str]:
    return bearer(context["tokens"][0])


def _platform_admin(client: TestClient, db_session: Session) -> tuple[dict[str, str], str]:
    admin_id = make_user(db_session)
    db_session.commit()
    settings = Settings(_env_file=None, platform_admins=str(admin_id))
    client.app.dependency_overrides[get_settings] = lambda: settings

    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return bearer(make_token(db_session, admin_id)), str(admin_id)


def test_org_finance_hides_joga_fee_from_owner_and_exposes_it_to_admin(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    organization_id = context["organization"].id
    complete_booking(api, context)

    summary = api.get(
        f"/api/v1/organizations/{organization_id}/financial/summary",
        headers=_owner_headers(context),
    )
    assert summary.status_code == 200, summary.text
    assert "joga_fee_cents" not in summary.json()
    assert summary.json()["venue_price_cents"] == 40_000

    commission = api.get(
        f"/api/v1/organizations/{organization_id}/financial/commission",
        headers=_owner_headers(context),
    )
    assert commission.status_code == 200, commission.text
    assert "joga_fee_cents" not in commission.json()["totals"]
    assert commission.json()["totals"]["venue_price_cents"] == 40_000

    outsider = make_user(db_session)
    outsider_token = make_token(db_session, outsider)
    hidden = api.get(
        f"/api/v1/organizations/{organization_id}/financial/summary",
        headers=bearer(outsider_token),
    )
    assert hidden.status_code == 404

    admin_headers, admin_id = _platform_admin(client, db_session)
    platform = api.get(
        f"/api/v1/admin/finance/organizations/{organization_id}/summary",
        headers=admin_headers,
    )
    assert platform.status_code == 200, platform.text
    assert platform.json()["joga_fee_cents"] == 8_000
    assert platform.json()["venue_price_cents"] == 40_000

    # Ser dono da organização não concede administração de plataforma.
    forbidden = api.get(
        f"/api/v1/admin/finance/organizations/{organization_id}/summary",
        headers=_owner_headers(context),
    )
    assert forbidden.status_code == 403
    assert forbidden.json() == {"detail": {"code": "forbidden"}}

    audit = db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "finance.export")
    )
    assert audit == 0
    assert admin_id


def test_monthly_export_contract_determinism_and_authorization(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    organization_id = context["organization"].id
    complete_booking(api, context)

    transaction = db_session.scalar(
        select(LedgerTransaction).order_by(LedgerTransaction.occurred_at)
    )
    assert transaction is not None
    occurred_at = transaction.occurred_at
    if occurred_at.tzinfo is None:
        occurred_at = occurred_at.replace(tzinfo=UTC)
    month = occurred_at.strftime("%Y-%m")

    url = f"/api/v1/organizations/{organization_id}/financial/export?month={month}"
    first = api.get(url, headers=_owner_headers(context))
    assert first.status_code == 200, first.text
    assert first.headers["content-type"].startswith("text/csv")
    assert first.headers["content-disposition"] == f'attachment; filename="finance-{month}.csv"'
    assert first.headers["x-finance-month"] == month
    assert int(first.headers["x-export-rows"]) > 0
    assert first.headers["x-export-truncated"] == "false"

    rows = list(csv.reader(io.StringIO(first.text)))
    assert rows[0] == list(MONTHLY_EXPORT_COLUMNS)
    assert "joga_fee_cents" not in first.text
    assert "user_id" not in first.text

    # Mesmo mês, mesmo estado => mesmo conteúdo.
    second = api.get(url, headers=_owner_headers(context))
    assert second.status_code == 200
    assert second.text == first.text

    # Mês sem fatos: só cabeçalho; dados novos em outro mês não o alteram.
    closed = "2020-01"
    closed_url = f"/api/v1/organizations/{organization_id}/financial/export?month={closed}"
    empty = api.get(closed_url, headers=_owner_headers(context))
    assert empty.status_code == 200
    assert empty.headers["x-export-rows"] == "0"
    assert empty.text == ",".join(MONTHLY_EXPORT_COLUMNS) + "\n"

    other_context = setup_booking(db_session)
    complete_booking(api, other_context)
    still_empty = api.get(closed_url, headers=_owner_headers(context))
    assert still_empty.status_code == 200
    assert still_empty.text == empty.text

    # Autorização negativa.
    unauthenticated = api.get(url)
    assert unauthenticated.status_code == 401

    outsider = make_user(db_session)
    outsider_token = make_token(db_session, outsider)
    hidden = api.get(url, headers=bearer(outsider_token))
    assert hidden.status_code == 404

    invalid_month = api.get(
        f"/api/v1/organizations/{organization_id}/financial/export?month=2026-13",
        headers=_owner_headers(context),
    )
    assert invalid_month.status_code == 422

    # Auditoria da exportação.
    audits = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "finance.export").order_by(AuditLog.created_at)
    ).all()
    assert len(audits) == 4
    assert all(item.organization_id == organization_id for item in audits)
    assert all(item.details is not None for item in audits)
    assert audits[0].details is not None
    assert audits[0].details["month"] == month
    assert audits[0].details["format"] == "csv"
