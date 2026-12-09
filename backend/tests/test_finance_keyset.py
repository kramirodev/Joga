"""Paginação keyset do financeiro por ``(occurred_at DESC, id DESC)`` (Q-13 fatia 3).

Cobre o extrato da organização (``/financial/statement``) e os eventos
financeiros administrativos (``/admin/finance/events``): primeira página,
próxima sem repetir, última, ``before_id``, cursor inválido/fora do escopo,
``offset`` preservado, isolamento entre organizações, autorização e desempate
por ``id`` quando os timestamps são iguais.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_session
from app.modules.finance.events import record_event
from app.modules.finance.models import FinanceEvent
from app.modules.ledger.models import LedgerAccount, LedgerEntry, LedgerTransaction
from tests.helpers_results import make_token, make_user
from tests.test_bookings_api import api_client, bearer, create_booking, setup_booking
from tests.test_financials import complete_booking

BASE = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)


def _platform_admin(
    client: TestClient,
    db_session: Session,
) -> dict[str, str]:
    admin_id = make_user(db_session)
    db_session.commit()
    settings = Settings(_env_file=None, platform_admins=str(admin_id))
    client.app.dependency_overrides[get_settings] = lambda: settings

    def override_session() -> Iterator[Session]:
        yield db_session

    client.app.dependency_overrides[get_session] = override_session
    return bearer(make_token(db_session, admin_id))


def _record_events(
    session: Session,
    *,
    ref_id: uuid.UUID,
    count: int,
    occurred_at: datetime | None = None,
) -> list[FinanceEvent]:
    events = [
        record_event(
            session,
            "ticket_lot.issued",
            ref_type="booking",
            ref_id=ref_id,
            metadata={"qty": index + 1},
            occurred_at=occurred_at or BASE + timedelta(hours=index),
            dedupe_key=f"keyset:{uuid.uuid4()}",
        )
        for index in range(count)
    ]
    session.commit()
    return events


def _admin_page(
    api: TestClient,
    headers: dict[str, str],
    **params: object,
) -> dict:
    response = api.get("/api/v1/admin/finance/events", headers=headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _statement_page(
    api: TestClient,
    headers: dict[str, str],
    organization_id: uuid.UUID,
    **params: object,
) -> dict:
    response = api.get(
        f"/api/v1/organizations/{organization_id}/financial/statement",
        headers=headers,
        params=params,
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_admin_events_keyset_walks_pages_without_overlap(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    scope = uuid.uuid4()
    events = _record_events(db_session, ref_id=scope, count=5)
    expected = [str(event.id) for event in reversed(events)]
    filters = {"ref_type": "booking", "ref_id": str(scope)}

    first = _admin_page(api, headers, limit=2, **filters)
    assert [item["id"] for item in first["items"]] == expected[:2]
    assert first["total"] == 5
    assert first["has_more"] is True
    assert first["next_after_id"] == expected[1]
    assert first["prev_before_id"] is None

    second = _admin_page(api, headers, limit=2, after_id=first["next_after_id"], **filters)
    assert [item["id"] for item in second["items"]] == expected[2:4]
    assert second["has_more"] is True
    assert second["prev_before_id"] == expected[2]

    last = _admin_page(api, headers, limit=2, after_id=second["next_after_id"], **filters)
    assert [item["id"] for item in last["items"]] == expected[4:]
    assert last["has_more"] is False
    assert last["next_after_id"] is None

    seen = [item["id"] for page in (first, second, last) for item in page["items"]]
    assert seen == expected
    assert len(set(seen)) == 5

    # ``before_id`` volta para a página imediatamente mais nova.
    previous = _admin_page(api, headers, limit=2, before_id=expected[2], **filters)
    assert [item["id"] for item in previous["items"]] == expected[:2]
    assert previous["prev_before_id"] == expected[0]
    # No topo não há página mais nova.
    top = _admin_page(api, headers, limit=2, before_id=expected[0], **filters)
    assert top["items"] == []
    assert top["has_more"] is False


def test_admin_events_offset_still_works_and_cursor_wins(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    scope = uuid.uuid4()
    events = _record_events(db_session, ref_id=scope, count=4)
    expected = [str(event.id) for event in reversed(events)]
    filters = {"ref_type": "booking", "ref_id": str(scope)}

    # Contrato antigo: offset/limit continuam idênticos.
    paged = _admin_page(api, headers, limit=2, offset=1, **filters)
    assert [item["id"] for item in paged["items"]] == expected[1:3]
    assert paged["offset"] == 1
    assert paged["prev_before_id"] == expected[1]

    # Cursor tem precedência sobre offset.
    with_cursor = _admin_page(
        api,
        headers,
        limit=2,
        offset=2,
        after_id=expected[1],
        **filters,
    )
    without_offset = _admin_page(api, headers, limit=2, after_id=expected[1], **filters)
    assert [item["id"] for item in with_cursor["items"]] == expected[2:4]
    assert with_cursor["items"] == without_offset["items"]
    assert with_cursor["offset"] == 0


def test_admin_events_cursor_validation_and_scope(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    scope = uuid.uuid4()
    other_scope = uuid.uuid4()
    events = _record_events(db_session, ref_id=scope, count=2)
    _record_events(db_session, ref_id=other_scope, count=2)
    filters = {"ref_type": "booking", "ref_id": str(scope)}

    malformed = api.get(
        "/api/v1/admin/finance/events",
        headers=headers,
        params={"after_id": "nao-e-uuid"},
    )
    assert malformed.status_code == 422

    unknown = api.get(
        "/api/v1/admin/finance/events",
        headers=headers,
        params={"after_id": str(uuid.uuid4())},
    )
    assert unknown.status_code == 404
    assert unknown.json() == {"detail": {"code": "cursor_not_found"}}

    # Cursor de outro escopo (outro ref_id) não vaza nem é aceito.
    out_of_scope = api.get(
        "/api/v1/admin/finance/events",
        headers=headers,
        params={**filters, "after_id": str(uuid.uuid4())},
    )
    assert out_of_scope.status_code == 404

    conflicting = api.get(
        "/api/v1/admin/finance/events",
        headers=headers,
        params={"after_id": str(events[0].id), "before_id": str(events[1].id)},
    )
    assert conflicting.status_code == 400
    assert conflicting.json() == {"detail": {"code": "conflicting_cursor"}}

    # ``limit`` do admin mantém o teto histórico 200 (usado pelo painel no CSV).
    maximum = api.get(
        "/api/v1/admin/finance/events",
        headers=headers,
        params={**filters, "limit": 200},
    )
    assert maximum.status_code == 200
    assert maximum.json()["limit"] == 200
    maximum_csv = api.get(
        "/api/v1/admin/finance/events",
        headers=headers,
        params={**filters, "limit": 200, "format": "csv"},
    )
    assert maximum_csv.status_code == 200, maximum_csv.text
    assert maximum_csv.headers["content-type"].startswith("text/csv")
    assert (
        api.get("/api/v1/admin/finance/events", headers=headers, params={"limit": 201}).status_code
        == 422
    )
    assert (
        api.get("/api/v1/admin/finance/events", headers=headers, params={"limit": 0}).status_code
        == 422
    )

    # Sem platform_admin não lê eventos financeiros.
    player_id = make_user(db_session)
    db_session.commit()
    player = bearer(make_token(db_session, player_id))
    assert api.get("/api/v1/admin/finance/events", headers=player).status_code == 403


def test_admin_events_tie_breaks_equal_timestamps_by_id(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    headers = _platform_admin(client, db_session)
    scope = uuid.uuid4()
    events = _record_events(db_session, ref_id=scope, count=3, occurred_at=BASE)
    expected = [str(event_id) for event_id in sorted((e.id for e in events), reverse=True)]
    filters = {"ref_type": "booking", "ref_id": str(scope)}

    walked: list[str] = []
    after_id: str | None = None
    for _ in range(3):
        page = _admin_page(
            api,
            headers,
            limit=1,
            **filters,
            **({"after_id": after_id} if after_id is not None else {}),
        )
        assert len(page["items"]) == 1
        walked.append(page["items"][0]["id"])
        after_id = page["next_after_id"]
    assert walked == expected
    assert len(set(walked)) == 3
    assert after_id is None


def _ledger_rows(
    session: Session,
    *,
    organization_id: uuid.UUID,
    booking_id: uuid.UUID,
    count: int,
    occurred_at: datetime,
    step: timedelta = timedelta(0),
) -> list[uuid.UUID]:
    account = LedgerAccount(
        code=f"venue:{uuid.uuid4()}",
        kind="liability",
        owner_kind="venue",
        owner_id=organization_id,
    )
    session.add(account)
    session.flush()
    ids: list[uuid.UUID] = []
    for index in range(count):
        transaction = LedgerTransaction(
            kind="booking_confirmed",
            ref_type="booking",
            ref_id=booking_id,
            idempotency_key=f"keyset:{uuid.uuid4()}",
            occurred_at=occurred_at + step * index,
        )
        session.add(transaction)
        session.flush()
        session.add(
            LedgerEntry(
                transaction_id=transaction.id,
                account_id=account.id,
                direction="C",
                amount_cents=10_000 + index,
            )
        )
        ids.append(transaction.id)
    session.commit()
    return ids


def test_statement_keyset_first_next_last_and_before(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    organization_id = context["organization"].id
    headers = bearer(context["tokens"][0])
    rows = _ledger_rows(
        db_session,
        organization_id=organization_id,
        booking_id=uuid.UUID(booking["id"]),
        count=4,
        occurred_at=BASE,
        step=timedelta(minutes=1),
    )
    expected = [str(row_id) for row_id in reversed(rows)]

    full = _statement_page(api, headers, organization_id, limit=100)
    assert [entry["id"] for entry in full["entries"]] == expected
    assert full["total"] == 4
    assert full["has_more"] is False
    assert full["next_after_id"] is None

    walked: list[str] = []
    after_id: str | None = None
    while True:
        params: dict[str, object] = {"limit": 1}
        if after_id is not None:
            params["after_id"] = after_id
        page = _statement_page(api, headers, organization_id, **params)
        assert len(page["entries"]) == 1
        walked.extend(entry["id"] for entry in page["entries"])
        if not page["has_more"]:
            assert page["next_after_id"] is None
            break
        after_id = page["next_after_id"]
        assert after_id is not None
    assert walked == expected
    assert len(set(walked)) == len(expected)

    # ``before_id`` devolve a página imediatamente mais nova.
    previous = _statement_page(
        api,
        headers,
        organization_id,
        limit=2,
        before_id=expected[2],
    )
    assert [entry["id"] for entry in previous["entries"]] == expected[:2]
    assert previous["prev_before_id"] == expected[0]


def test_statement_offset_still_works(client: TestClient, db_session: Session) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    organization_id = context["organization"].id
    headers = bearer(context["tokens"][0])
    rows = _ledger_rows(
        db_session,
        organization_id=organization_id,
        booking_id=uuid.UUID(booking["id"]),
        count=3,
        occurred_at=BASE,
        step=timedelta(minutes=1),
    )

    full = _statement_page(api, headers, organization_id, limit=100)["entries"]
    assert [entry["id"] for entry in full] == [str(row_id) for row_id in reversed(rows)]
    paged = _statement_page(api, headers, organization_id, limit=1, offset=1)
    assert [entry["id"] for entry in paged["entries"]] == [full[1]["id"]]
    assert paged["offset"] == 1
    assert paged["total"] == len(full)


def test_statement_cursor_is_org_scoped_and_validated(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    complete_booking(api, context)
    organization_id = context["organization"].id
    headers = bearer(context["tokens"][0])
    anchor = _statement_page(api, headers, organization_id, limit=1)["entries"][0]["id"]

    other_context = setup_booking(db_session)
    other_organization_id = other_context["organization"].id
    other_headers = bearer(other_context["tokens"][0])

    # Cursor de outra organização: 404 sem revelar a linha.
    leaked = api.get(
        f"/api/v1/organizations/{other_organization_id}/financial/statement",
        headers=other_headers,
        params={"after_id": anchor},
    )
    assert leaked.status_code == 404
    assert leaked.json() == {"detail": {"code": "cursor_not_found"}}

    malformed = api.get(
        f"/api/v1/organizations/{organization_id}/financial/statement",
        headers=headers,
        params={"before_id": "nao-e-uuid"},
    )
    assert malformed.status_code == 422

    unknown = api.get(
        f"/api/v1/organizations/{organization_id}/financial/statement",
        headers=headers,
        params={"after_id": str(uuid.uuid4())},
    )
    assert unknown.status_code == 404
    assert unknown.json() == {"detail": {"code": "cursor_not_found"}}

    conflicting = api.get(
        f"/api/v1/organizations/{organization_id}/financial/statement",
        headers=headers,
        params={"after_id": anchor, "before_id": anchor},
    )
    assert conflicting.status_code == 400
    assert conflicting.json() == {"detail": {"code": "conflicting_cursor"}}

    # Quem não é da organização não consulta nem usa cursor.
    outsider = bearer(make_token(db_session, make_user(db_session)))
    hidden = api.get(
        f"/api/v1/organizations/{organization_id}/financial/statement",
        headers=outsider,
        params={"after_id": anchor},
    )
    assert hidden.status_code == 404
    assert hidden.json() == {"detail": {"code": "organization_not_found"}}

    assert (
        api.get(
            f"/api/v1/organizations/{organization_id}/financial/statement",
            headers=headers,
            params={"limit": 101},
        ).status_code
        == 422
    )


def test_statement_tie_breaks_equal_timestamps_by_id(
    client: TestClient,
    db_session: Session,
) -> None:
    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    organization_id = context["organization"].id
    headers = bearer(context["tokens"][0])
    rows = _ledger_rows(
        db_session,
        organization_id=organization_id,
        booking_id=uuid.UUID(booking["id"]),
        count=3,
        occurred_at=BASE,
    )
    expected = [str(row_id) for row_id in sorted(rows, reverse=True)]

    first = _statement_page(api, headers, organization_id, limit=2)
    assert [entry["id"] for entry in first["entries"]] == expected[:2]
    assert first["has_more"] is True
    assert first["next_after_id"] == expected[1]

    second = _statement_page(
        api,
        headers,
        organization_id,
        limit=2,
        after_id=first["next_after_id"],
    )
    assert [entry["id"] for entry in second["entries"]] == expected[2:]
    assert second["has_more"] is False
    assert second["next_after_id"] is None

    walked = [entry["id"] for entry in first["entries"] + second["entries"]]
    assert walked == expected
    assert len(set(walked)) == 3

    previous = _statement_page(
        api,
        headers,
        organization_id,
        limit=1,
        before_id=expected[1],
    )
    assert [entry["id"] for entry in previous["entries"]] == expected[:1]


def test_statement_cursor_respects_case_insensitive_ids(
    client: TestClient,
    db_session: Session,
) -> None:
    """UUID em maiúsculas é aceito e resolve a mesma âncora."""

    api = api_client(client, db_session)
    context = setup_booking(db_session)
    booking = create_booking(api, context, context["lobbies"][0])
    organization_id = context["organization"].id
    headers = bearer(context["tokens"][0])
    _ledger_rows(
        db_session,
        organization_id=organization_id,
        booking_id=uuid.UUID(booking["id"]),
        count=2,
        occurred_at=BASE,
        step=timedelta(minutes=1),
    )
    first = _statement_page(api, headers, organization_id, limit=1)
    anchor = first["entries"][0]["id"]

    upper = _statement_page(
        api,
        headers,
        organization_id,
        limit=1,
        after_id=anchor.upper(),
    )
    lower = _statement_page(
        api,
        headers,
        organization_id,
        limit=1,
        after_id=anchor,
    )
    assert upper["entries"][0]["id"] == lower["entries"][0]["id"]
