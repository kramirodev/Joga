"""Verificação por dentro dos fluxos do dono (lobby, ingressos, insígnias, elos).

Roda apenas contra um banco DEDICADO de verificação. O script recusa qualquer
URL cujo nome de banco não termine em ``joga_verify`` para nunca tocar em
``joga``, ``joga_lobby_test`` ou outro banco compartilhado.

Uso:
    cd backend
    set JOGA_DATABASE_URL=postgresql+psycopg://joga:joga@127.0.0.1:5434/joga_verify
    python -m alembic upgrade head
    python scripts/verify_owner_flows.py

O script apaga (TRUNCATE) as tabelas do schema público do banco de verificação,
semeia dados e exercita os fluxos via serviços e API. Ele imprime uma matriz
PASS/FAIL e termina com código 1 se qualquer verificação falhar.
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_ROOT))

os.environ.setdefault("JOGA_ENVIRONMENT", "test")
os.environ.setdefault("JOGA_AUTH_EMAIL_ENABLED", "false")
os.environ.setdefault("JOGA_AUTH_PHONE_ENABLED", "true")
os.environ.setdefault("JOGA_ALLOW_EMAIL_REGISTRATION", "true")
os.environ.setdefault("JOGA_ALLOW_PHONE_REGISTRATION", "true")
os.environ.setdefault("JOGA_SIGNUP_MODE", "open")
os.environ.setdefault("JOGA_EMAIL_PROVIDER", "none")
os.environ.setdefault("JOGA_OBSERVABILITY_ENABLED", "false")
os.environ.setdefault("JOGA_TICKET_PURCHASE_ENABLED", "false")

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402
from sqlalchemy import create_engine, func, inspect, select, text  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.api.v1.avatar import get_avatar_moderator  # noqa: E402
from app.api.v1.geo import get_postal_code_resolver  # noqa: E402
from app.core.config import DEFAULT_TOKEN_HASH_SECRET, Settings, get_settings  # noqa: E402
from app.infrastructure.database.base import Base  # noqa: E402
from app.infrastructure.database.dependency import get_session  # noqa: E402
from app.main import create_app  # noqa: E402
from app.modules.avatar.storage import get_avatar_storage  # noqa: E402
from app.modules.bookings.models import Booking  # noqa: E402
from app.modules.catalog_v2.season_pass_grant import grant_active_season_pass  # noqa: E402
from app.modules.catalog_v2.seed import seed_catalog_v2  # noqa: E402
from app.modules.closed_lobbies.models import (  # noqa: E402
    ClosedLobby,
    ClosedLobbyJoinRequest,
    ClosedLobbyParticipant,
    ClosedLobbyPoll,
)
from app.modules.closed_lobbies.service import (  # noqa: E402
    ticket_balance as service_ticket_balance,
)
from app.modules.identity.models import User  # noqa: E402
from app.modules.identity.sessions import SessionService  # noqa: E402
from app.modules.lobby_keys.models import LobbyKey, LobbyKeyEvent  # noqa: E402
from app.modules.lobby_keys.service import balance as key_balance  # noqa: E402
from app.modules.lobby_keys.service import grant as grant_lobby_key  # noqa: E402
from app.modules.matches.models import Match, MatchParticipant  # noqa: E402
from app.modules.matchmaking.models import Lobby, QueueEntry  # noqa: E402
from app.modules.matchmaking.service import MatchmakingService  # noqa: E402
from app.modules.organizations.models import Organization, OrganizationVenue  # noqa: E402
from app.modules.organizations.platform import ensure_platform_organization  # noqa: E402
from app.modules.passes.plans import seed_default_plans  # noqa: E402
from app.modules.pricing.service import seed_default_bands  # noqa: E402
from app.modules.profile.cep import PostalCodeLocation  # noqa: E402
from app.modules.profile.models import (  # noqa: E402
    Availability,
    Sport,
    SportFormat,
    UserProfile,
    UserRegion,
    UserSportProfile,
)
from app.modules.ratings.models import (  # noqa: E402
    ALGORITHM_VERSION,
    RatingAccount,
    SeasonPlacement,
)
from app.modules.ratings.service import RatingService  # noqa: E402
from app.modules.season.models import Season, SeasonProgress  # noqa: E402
from app.modules.season.service import (  # noqa: E402
    award_badge,
    honored_badge,
    seed_current_season,
    seed_season_track,
    xp_for_level,
)
from app.modules.tickets.models import (  # noqa: E402
    TicketHold,
    TicketLedgerEntry,
    TicketLot,
)
from app.modules.tickets.service import seed_default_packs  # noqa: E402
from app.modules.venues.models import (  # noqa: E402
    VenueAvailability,
    VenueSpace,
    VenueSport,
)
from app.modules.venues.storage import LocalPhotoStorage  # noqa: E402
from app.modules.visual.seed import seed_default_visual_catalog  # noqa: E402

NOW = datetime.now(UTC)
START = (NOW + timedelta(days=2)).replace(hour=18, minute=0, second=0, microsecond=0)
CHEAPEST = "economica_dia"


@dataclass
class Check:
    area: str
    name: str
    passed: bool
    evidence: str


CHECKS: list[Check] = []


def check(area: str, name: str, passed: bool, evidence: str) -> None:
    CHECKS.append(Check(area=area, name=name, passed=passed, evidence=evidence))
    status = "PASS" if passed else "FAIL"
    print(f"[{status}] {area} :: {name} :: {evidence}")


def expect_status(
    area: str,
    name: str,
    response: Any,
    expected: int,
    *,
    code: str | None = None,
) -> None:
    body: Any
    try:
        body = response.json()
    except Exception:  # noqa: BLE001
        body = response.text
    actual_code = None
    if isinstance(body, dict):
        detail = body.get("detail")
        if isinstance(detail, dict):
            actual_code = detail.get("code")
    ok = response.status_code == expected and (code is None or actual_code == code)
    check(
        area,
        name,
        ok,
        f"status={response.status_code} code={actual_code} expected={expected}/{code}",
    )


def assert_db_name(url: str) -> None:
    db_name = url.rsplit("/", 1)[-1].split("?", 1)[0]
    if not db_name.endswith("joga_verify"):
        raise SystemExit(
            f"RECUSADO: JOGA_DATABASE_URL aponta para {db_name!r}; use um banco *joga_verify*."
        )


def reset_database(session: Session) -> None:
    existing = set(inspect(session.get_bind()).get_table_names())
    names = [table.name for table in Base.metadata.sorted_tables if table.name in existing]
    quoted = ", ".join(f'"{name}"' for name in names)
    session.execute(text(f"TRUNCATE TABLE {quoted} RESTART IDENTITY CASCADE"))
    session.commit()


def seed_base(session: Session) -> tuple[Sport, SportFormat]:
    ensure_platform_organization(session)
    seed_default_bands(session)
    seed_default_packs(session)
    seed_default_plans(session)
    seed_default_visual_catalog(session)
    seed_catalog_v2(session)
    season = seed_current_season(session)
    seed_season_track(session, season)
    session.commit()

    sport = Sport(slug="futebol", name="Futebol")
    session.add(sport)
    session.flush()
    sport_format = SportFormat(
        sport_id=sport.id,
        slug="futebol-5x5",
        name="Futebol 5x5",
        team_size=5,
        total_participants=10,
        play_minutes=50,
        break_minutes=10,
        duration_minutes=60,
        players_per_team=5,
        period_count=1,
        score_model="goals",
        positions=[],
        version=1,
    )
    session.add(sport_format)
    session.commit()
    return sport, sport_format


def make_user(session: Session, format_id: uuid.UUID, name: str) -> tuple[uuid.UUID, str]:
    user = User(status="active")
    session.add(user)
    session.flush()
    session.add(UserProfile(user_id=user.id, display_name=name))
    session.add(
        UserRegion(
            user_id=user.id,
            source="cep",
            cep="01001000",
            city="São Paulo",
            state="SP",
            radius_km=10,
            center_lat=-23.55,
            center_lng=-46.63,
        )
    )
    session.add(
        UserSportProfile(
            user_id=user.id,
            format_id=format_id,
            level="intermediate",
            court_preference="ANY",
        )
    )
    for weekday in range(1, 8):
        session.add(
            Availability(
                user_id=user.id,
                weekday=weekday,
                start_time=time(0, 0),
                end_time=time(23, 59),
                timezone="UTC",
            )
        )
    tokens = SessionService(
        session,
        DEFAULT_TOKEN_HASH_SECRET,
        access_ttl_seconds=3600,
        refresh_absolute_ttl_days=30,
        refresh_idle_ttl_days=7,
    ).issue(user.id)
    session.commit()
    return user.id, tokens.access_token


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def give_tickets(session: Session, user_id: uuid.UUID, amount: int) -> None:
    session.add(
        TicketLot(
            user_id=user_id,
            source="free_level",
            original_amount=amount,
            remaining=amount,
        )
    )
    session.commit()


def error_code(response: Any) -> str | None:
    try:
        detail = response.json().get("detail")
    except Exception:  # noqa: BLE001
        return None
    return detail.get("code") if isinstance(detail, dict) else None


def add_private_space(
    session: Session,
    sport_id: uuid.UUID,
    *,
    name: str,
    price_cents: int,
    start: datetime,
) -> tuple[OrganizationVenue, VenueSpace]:
    suffix = uuid.uuid4().hex[:10]
    organization = Organization(
        name=f"Arena {name} {suffix}",
        verification_status="verified",
        payout_status="active",
        pix_key=f"12345678{suffix[:6]}",
        pix_key_type="cnpj",
        legal_document=f"12345678{suffix[:6]}",
    )
    session.add(organization)
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=f"Venue {name}",
        timezone="UTC",
        city="São Paulo",
        state="SP",
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(
        organization_venue_id=venue.id,
        name=name,
        price_cents=price_cents,
    )
    session.add(space)
    session.flush()
    session.add(VenueSport(venue_space_id=space.id, sport_id=sport_id))
    session.add(
        VenueAvailability(
            venue_space_id=space.id,
            weekday=start.isoweekday(),
            start_time=time(17, 0),
            end_time=time(23, 0),
            price_cents=price_cents,
            slot_minutes=60,
        )
    )
    session.commit()
    return venue, space


def add_public_space(
    session: Session,
    sport_id: uuid.UUID,
    *,
    name: str,
    start: datetime,
) -> tuple[OrganizationVenue, VenueSpace]:
    organization = Organization(name=f"JOGA {name}", is_platform=True)
    session.add(organization)
    session.flush()
    venue = OrganizationVenue(
        organization_id=organization.id,
        name=f"Local {name}",
        timezone="UTC",
        city="São Paulo",
        state="SP",
        is_public=True,
    )
    session.add(venue)
    session.flush()
    space = VenueSpace(
        organization_venue_id=venue.id,
        name=name,
        price_cents=0,
    )
    session.add(space)
    session.flush()
    session.add(VenueSport(venue_space_id=space.id, sport_id=sport_id))
    session.add(
        VenueAvailability(
            venue_space_id=space.id,
            weekday=start.isoweekday(),
            start_time=time(17, 0),
            end_time=time(23, 0),
            price_cents=0,
            slot_minutes=60,
        )
    )
    session.commit()
    return venue, space


def run_poll(
    api: TestClient,
    session: Session,
    lobby_id: uuid.UUID,
    owner_token: str,
    member_tokens: list[str],
    *,
    category: str = CHEAPEST,
    who_decides: str = "SYSTEM",
) -> ClosedLobbyPoll:
    opened = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll",
        headers=bearer(owner_token),
    )
    expect_status("lobby-fechado", "abrir enquete de quadra", opened, 201)
    for token in [owner_token, *member_tokens]:
        voted = api.post(
            f"/api/v1/closed-lobbies/{lobby_id}/poll/vote",
            headers=bearer(token),
            json={"category": category, "who_decides": who_decides},
        )
        expect_status("lobby-fechado", "votar na enquete", voted, 200)
    poll = session.scalars(
        select(ClosedLobbyPoll).where(ClosedLobbyPoll.lobby_id == lobby_id)
    ).one()
    poll.closes_at = NOW - timedelta(seconds=1)
    poll.opened_at = poll.closes_at - timedelta(minutes=10)
    session.commit()
    executed = api.post(
        f"/api/v1/closed-lobbies/{lobby_id}/poll/execute",
        headers=bearer(owner_token),
    )
    expect_status("lobby-fechado", "executar enquete", executed, 200)
    session.refresh(poll)
    return poll


# ---------------------------------------------------------------------------
# 1. Lobby do matchmaking x lobby criado pelo usuário
# ---------------------------------------------------------------------------


def verify_matchmaking_lobby(
    api: TestClient,
    session: Session,
    sport_format: SportFormat,
) -> None:
    users = [make_user(session, sport_format.id, f"Fila {index}") for index in range(11)]
    tokens = [token for _, token in users]
    for token in tokens[:10]:
        response = api.post(
            "/api/v1/matchmaking/queue",
            headers=bearer(token),
            json={"format_id": str(sport_format.id), "mode": "casual", "court_preference": "ANY"},
        )
        expect_status("matchmaking", "entrar na fila casual", response, 201)

    waiting = session.scalar(
        select(func.count(QueueEntry.id)).where(QueueEntry.status == "waiting")
    )
    check("matchmaking", "fila aguardando 10 entradas", waiting == 10, f"waiting={waiting}")

    service = MatchmakingService(session)
    run = service.run_once(now=NOW + timedelta(minutes=1))
    session.commit()
    check(
        "matchmaking",
        "worker forma lobby e partida",
        run.lobbies_formed >= 1,
        f"lobbies_formed={run.lobbies_formed}",
    )

    lobby = session.scalars(
        select(Lobby).where(Lobby.origin == "matchmaking").order_by(Lobby.created_at.desc())
    ).first()
    match = (
        session.scalars(
            select(Match).join(Lobby, Lobby.id == Match.lobby_id).where(Match.lobby_id == lobby.id)
        ).first()
        if lobby
        else None
    )
    participants = session.scalar(
        select(func.count())
        .select_from(QueueEntry)
        .where(QueueEntry.lobby_id == (lobby.id if lobby else uuid.uuid4()))
        .where(QueueEntry.status == "matched")
    )
    check(
        "matchmaking",
        "entrada matched aponta para lobby e cria match",
        bool(lobby)
        and bool(match)
        and participants == 10
        and lobby.status == "scheduled"
        and match.state == "PENDING_CONFIRMATION",
        (
            f"lobby={lobby.id if lobby else None} status={lobby.status if lobby else None} "
            f"match={match.id if match else None} matched_entries={participants}"
        ),
    )

    # Cancelamento da fila: entrada ainda waiting pode sair; matched não.
    late_token = tokens[10]
    entered = api.post(
        "/api/v1/matchmaking/queue",
        headers=bearer(late_token),
        json={"format_id": str(sport_format.id), "mode": "casual", "court_preference": "ANY"},
    )
    expect_status("matchmaking", "entrar na fila para cancelar", entered, 201)
    left = api.delete("/api/v1/matchmaking/queue", headers=bearer(late_token))
    expect_status("matchmaking", "cancelar entrada waiting", left, 204)
    cancelled = session.scalars(
        select(QueueEntry)
        .where(QueueEntry.user_id == users[10][0])
        .order_by(QueueEntry.created_at.desc())
    ).first()
    check(
        "matchmaking",
        "entrada cancelada registra motivo",
        cancelled is not None
        and cancelled.status == "cancelled"
        and cancelled.close_reason == "user_leave",
        (
            f"status={cancelled.status if cancelled else None} "
            f"reason={cancelled.close_reason if cancelled else None}"
        ),
    )
    matched_cancel = api.delete("/api/v1/matchmaking/queue", headers=bearer(tokens[0]))
    expect_status(
        "matchmaking",
        "cancelar entrada já matched é negado",
        matched_cancel,
        404,
        code="not_queued",
    )

    # Recusa da partida formada dissolve partida e lobby.
    declined = api.post(
        f"/api/v1/matches/{match.id}/decline",
        headers=bearer(tokens[0]),
    )
    expect_status("matchmaking", "recusar partida formada", declined, 200)
    session.refresh(match)
    session.refresh(lobby)
    check(
        "matchmaking",
        "recusa dissolve partida e lobby",
        match.state == "CANCELLED" and lobby.status == "cancelled",
        f"match={match.state} lobby={lobby.status}",
    )


def verify_closed_lobbies(
    api: TestClient,
    session: Session,
    sport_format: SportFormat,
    sport: Sport,
) -> None:
    owner_id, owner_token = make_user(session, sport_format.id, "Dono público")
    first = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "level": "intermediate",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "CLOSED",
        },
    )
    expect_status("lobby-fechado", "criar lobby CLOSED", first, 201)
    second = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "level": "intermediate",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "CLOSED",
        },
    )
    expect_status(
        "lobby-fechado", "segundo lobby ativo é negado", second, 409, code="active_lobby_exists"
    )

    public_lobby = session.scalars(
        select(ClosedLobby)
        .where(ClosedLobby.owner_id == owner_id)
        .order_by(ClosedLobby.created_at.desc())
    ).first()
    check(
        "lobby-fechado",
        "lobby CLOSED nasce OPEN sem chave",
        public_lobby is not None
        and public_lobby.queue_join_mode == "CLOSED"
        and public_lobby.status == "OPEN"
        and key_balance(session, owner_id) == 0,
        (
            f"status={public_lobby.status if public_lobby else None} "
            f"mode={public_lobby.queue_join_mode if public_lobby else None} "
            f"keys={key_balance(session, owner_id)}"
        ),
    )

    # AUTO sem chave deve negar.
    keyless_owner, keyless_token = make_user(session, sport_format.id, "Dono sem chave")
    no_key = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(keyless_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "AUTO",
        },
    )
    expect_status(
        "lobby-fechado", "AUTO sem Chave de Lobby é negado", no_key, 409, code="lobby_key_required"
    )

    # Com chave: nasce OPEN, chave HELD.
    grant_lobby_key(
        session,
        user_id=keyless_owner,
        source="pass",
        expires_at=NOW + timedelta(days=30),
    )
    session.commit()
    with_key = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(keyless_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "AUTO",
        },
    )
    expect_status("lobby-fechado", "AUTO com chave é criado", with_key, 201)
    auto_lobby = (
        session.get(ClosedLobby, uuid.UUID(with_key.json()["id"]))
        if with_key.status_code == 201
        else None
    )
    held = session.scalars(
        select(LobbyKey).where(
            LobbyKey.held_lobby_id == (auto_lobby.id if auto_lobby else uuid.uuid4())
        )
    ).first()
    check(
        "lobby-fechado",
        "criação AUTO reserva chave HELD",
        bool(auto_lobby)
        and auto_lobby.queue_join_mode == "AUTO"
        and held is not None
        and held.status == "HELD"
        and key_balance(session, keyless_owner) == 0,
        (
            f"mode={auto_lobby.queue_join_mode if auto_lobby else None} "
            f"key={held.status if held else None} "
            f"keys_available={key_balance(session, keyless_owner)}"
        ),
    )

    # Preenchimento até FULL e recusa do 11º.
    fillers = [make_user(session, sport_format.id, f"Membro {index}") for index in range(9)]
    statuses: list[str] = []
    for _, token in fillers:
        response = api.post(
            f"/api/v1/closed-lobbies/{auto_lobby.id}/join",
            headers=bearer(token),
        )
        if response.status_code == 200:
            statuses.append(response.json()["status"])
    extra_id, extra_token = make_user(session, sport_format.id, "Membro excedente")
    full = api.post(
        f"/api/v1/closed-lobbies/{auto_lobby.id}/join",
        headers=bearer(extra_token),
    )
    expect_status("lobby-fechado", "entrada em lobby FULL é negada", full, 409, code="lobby_full")
    session.refresh(auto_lobby)
    count = session.scalar(
        select(func.count(ClosedLobbyParticipant.id)).where(
            ClosedLobbyParticipant.lobby_id == auto_lobby.id
        )
    )
    check(
        "lobby-fechado",
        "preenchimento AUTO chega a FULL",
        auto_lobby.status == "FULL" and count == 10,
        f"status={auto_lobby.status} participants={count} join_statuses={statuses[-2:]}",
    )

    # Cancelar devolve a chave HELD.
    cancelled = api.post(
        f"/api/v1/closed-lobbies/{auto_lobby.id}/cancel",
        headers=bearer(keyless_token),
    )
    expect_status("lobby-fechado", "dono cancela lobby AUTO", cancelled, 200)
    session.refresh(held)
    session.refresh(auto_lobby)
    check(
        "lobby-fechado",
        "cancelamento devolve chave para AVAILABLE",
        auto_lobby.status == "CANCELLED"
        and held.status == "AVAILABLE"
        and held.held_lobby_id is None
        and key_balance(session, keyless_owner) == 1,
        (
            f"lobby={auto_lobby.status} key={held.status} "
            f"available={key_balance(session, keyless_owner)}"
        ),
    )
    released = session.scalars(
        select(LobbyKeyEvent)
        .where(LobbyKeyEvent.key_id == held.id)
        .order_by(LobbyKeyEvent.created_at.desc())
    ).first()
    check(
        "lobby-fechado",
        "trilha registra evento released",
        released is not None and released.kind == "released",
        f"last_event={released.kind if released else None}",
    )

    # APPROVAL: pedido, aprovação e recusa.
    approval_owner, approval_token = make_user(session, sport_format.id, "Dono aprovação")
    grant_lobby_key(
        session,
        user_id=approval_owner,
        source="pass",
        expires_at=NOW + timedelta(days=30),
    )
    session.commit()
    approval = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(approval_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "APPROVAL",
        },
    )
    expect_status("lobby-fechado", "criar lobby APPROVAL", approval, 201)
    approval_id = uuid.UUID(approval.json()["id"])
    requester_id, requester_token = make_user(session, sport_format.id, "Pede entrada")
    direct = api.post(
        f"/api/v1/closed-lobbies/{approval_id}/join",
        headers=bearer(requester_token),
    )
    expect_status(
        "lobby-fechado",
        "entrada direta em APPROVAL é negada",
        direct,
        409,
        code="approval_required",
    )
    requested = api.post(
        f"/api/v1/closed-lobbies/{approval_id}/join-requests",
        headers=bearer(requester_token),
    )
    expect_status("lobby-fechado", "pedido de entrada cria PENDING", requested, 201)
    request_id = uuid.UUID(requested.json()["id"])
    listed = api.get(
        f"/api/v1/closed-lobbies/{approval_id}/join-requests",
        headers=bearer(approval_token),
    )
    expect_status("lobby-fechado", "dono lista pedidos", listed, 200)
    approved = api.post(
        f"/api/v1/closed-lobbies/{approval_id}/join-requests/{request_id}/approve",
        headers=bearer(approval_token),
    )
    expect_status("lobby-fechado", "dono aprova pedido", approved, 200)
    request_row = session.get(ClosedLobbyJoinRequest, request_id)
    participant = session.scalars(
        select(ClosedLobbyParticipant).where(
            ClosedLobbyParticipant.lobby_id == approval_id,
            ClosedLobbyParticipant.user_id == requester_id,
        )
    ).first()
    check(
        "lobby-fechado",
        "aprovação ocupa vaga e fecha pedido",
        request_row is not None and request_row.status == "APPROVED" and participant is not None,
        f"request={request_row.status if request_row else None} joined={participant is not None}",
    )
    denied = api.post(
        f"/api/v1/closed-lobbies/{approval_id}/cancel",
        headers=bearer(requester_token),
    )
    expect_status("lobby-fechado", "não-dono não cancela", denied, 403, code="not_lobby_owner")
    api.post(
        f"/api/v1/closed-lobbies/{approval_id}/cancel",
        headers=bearer(approval_token),
    )

    # AUTO recebendo jogador da fila casual.
    queue_owner, queue_owner_token = make_user(session, sport_format.id, "Dono AUTO fila")
    grant_lobby_key(
        session,
        user_id=queue_owner,
        source="pass",
        expires_at=NOW + timedelta(days=30),
    )
    session.commit()
    auto = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(queue_owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "AUTO",
        },
    )
    expect_status("lobby-fechado", "criar AUTO para preenchimento pela fila", auto, 201)
    auto_id = uuid.UUID(auto.json()["id"])
    queued_id, queued_token = make_user(session, sport_format.id, "Jogador da fila")
    enqueued = api.post(
        "/api/v1/matchmaking/queue",
        headers=bearer(queued_token),
        json={"format_id": str(sport_format.id), "mode": "casual", "court_preference": "ANY"},
    )
    expect_status("matchmaking", "jogador entra na fila para lobby AUTO", enqueued, 201)
    MatchmakingService(session).run_once(now=NOW + timedelta(minutes=1))
    session.commit()
    entry = session.scalars(
        select(QueueEntry)
        .where(QueueEntry.user_id == queued_id)
        .order_by(QueueEntry.created_at.desc())
    ).first()
    auto_participant = session.scalars(
        select(ClosedLobbyParticipant).where(
            ClosedLobbyParticipant.lobby_id == auto_id,
            ClosedLobbyParticipant.user_id == queued_id,
        )
    ).first()
    check(
        "lobby-fechado",
        "fila casual preenche lobby AUTO e marca entrada matched",
        entry is not None
        and entry.status == "matched"
        and entry.closed_lobby_id == auto_id
        and auto_participant is not None,
        (
            f"entry={entry.status if entry else None} "
            f"closed_lobby_id={entry.closed_lobby_id if entry else None} "
            f"participant={auto_participant is not None}"
        ),
    )
    queue_state = api.get("/api/v1/matchmaking/queue", headers=bearer(queued_token))
    expect_status("matchmaking", "estado da fila após encaixe", queue_state, 200)
    matched_payload = (
        queue_state.json().get("matched", []) if queue_state.status_code == 200 else []
    )
    check(
        "matchmaking",
        "estado da fila devolve closed_lobby do encaixe",
        len(matched_payload) == 1
        and matched_payload[0]["closed_lobby"]["id"] == str(auto_id)
        and matched_payload[0]["closed_lobby"]["queue_join_mode"] == "AUTO",
        f"matched={matched_payload}",
    )

    # Fluxo de quadra PRIVADA: rateio consome tickets e confirmar impede cancelar.
    court_owner, court_owner_token = make_user(session, sport_format.id, "Dono quadra")
    give_tickets(session, court_owner, 100)
    priv_lobby = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(court_owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PRIVATE",
            "payment_split": "ALL",
            "level": "intermediate",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
        },
    )
    expect_status("lobby-fechado", "criar lobby de quadra privada", priv_lobby, 201)
    priv_id = uuid.UUID(priv_lobby.json()["id"])
    member_id, member_token = make_user(session, sport_format.id, "Membro quadra")
    give_tickets(session, member_id, 100)
    joined = api.post(
        f"/api/v1/closed-lobbies/{priv_id}/join",
        headers=bearer(member_token),
    )
    expect_status("lobby-fechado", "segundo jogador entra na quadra privada", joined, 200)
    add_private_space(session, sport.id, name="Barata", price_cents=10_000, start=START)
    run_poll(api, session, priv_id, court_owner_token, [member_token])
    selected = api.post(
        f"/api/v1/closed-lobbies/{priv_id}/court",
        headers=bearer(court_owner_token),
        json={},
    )
    expect_status("lobby-fechado", "selecionar quadra privada cria rateio", selected, 200)
    settlement = api.get(
        f"/api/v1/closed-lobbies/{priv_id}/settlement",
        headers=bearer(court_owner_token),
    )
    expect_status("lobby-fechado", "consultar rateio", settlement, 200)
    total = settlement.json()["total_tickets"] if settlement.status_code == 200 else None
    check(
        "ingressos",
        "rateio privado total 10 tickets (5 por vaga)",
        total == 10,
        f"total_tickets={total}",
    )
    for token in (court_owner_token, member_token):
        paid = api.post(
            f"/api/v1/closed-lobbies/{priv_id}/settle",
            headers=bearer(token),
        )
        expect_status("lobby-fechado", "pagar cota do rateio", paid, 200)
    session.expire_all()
    priv = session.get(ClosedLobby, priv_id)
    booking = session.scalars(select(Booking).where(Booking.closed_lobby_id == priv_id)).one()
    holds = session.scalars(
        select(TicketHold).where(TicketHold.ref_type == "closed_lobby_settlement")
    ).all()
    consumption = session.scalar(
        select(func.count(TicketLedgerEntry.id)).where(TicketLedgerEntry.source == "consumption")
    )
    check(
        "ingressos",
        "rateio pago vira consumo e confirma lobby/reserva",
        priv is not None
        and priv.status == "CONFIRMED"
        and booking.status == "CONFIRMED"
        and all(hold.status == "CONSUMED" for hold in holds)
        and (consumption or 0) >= 2,
        (
            f"lobby={priv.status if priv else None} booking={booking.status} "
            f"holds={[hold.status for hold in holds]} consumption={consumption}"
        ),
    )
    for user_id in (court_owner, member_id):
        balance = service_ticket_balance(session, user_id)
        check(
            "ingressos",
            f"saldo após consumo de {user_id} é 95",
            balance == 95,
            f"balance={balance}",
        )
    blocked_cancel = api.post(
        f"/api/v1/closed-lobbies/{priv_id}/cancel",
        headers=bearer(court_owner_token),
    )
    expect_status(
        "lobby-fechado",
        "cancelar lobby CONFIRMED é negado (sem devolução)",
        blocked_cancel,
        409,
        code="confirmed_lobby",
    )

    # Cancelamento antes de pagar tudo devolve holds sem consumir.
    refund_owner, refund_owner_token = make_user(session, sport_format.id, "Dono reembolso")
    give_tickets(session, refund_owner, 100)
    refund_lobby = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(refund_owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PRIVATE",
            "payment_split": "ALL",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
        },
    )
    expect_status("lobby-fechado", "criar lobby para cancelar com hold", refund_lobby, 201)
    refund_id = uuid.UUID(refund_lobby.json()["id"])
    refund_member, refund_member_token = make_user(session, sport_format.id, "Membro reembolso")
    give_tickets(session, refund_member, 100)
    api.post(
        f"/api/v1/closed-lobbies/{refund_id}/join",
        headers=bearer(refund_member_token),
    )
    add_private_space(session, sport.id, name="Barata 2", price_cents=10_000, start=START)
    run_poll(api, session, refund_id, refund_owner_token, [refund_member_token])
    api.post(
        f"/api/v1/closed-lobbies/{refund_id}/court",
        headers=bearer(refund_owner_token),
        json={},
    )
    partial = api.post(
        f"/api/v1/closed-lobbies/{refund_id}/settle",
        headers=bearer(refund_member_token),
    )
    expect_status("ingressos", "membro paga hold parcial", partial, 200)
    before_cancel = service_ticket_balance(session, refund_member)
    cancel = api.post(
        f"/api/v1/closed-lobbies/{refund_id}/cancel",
        headers=bearer(refund_owner_token),
    )
    expect_status("lobby-fechado", "cancelar antes de pagar tudo", cancel, 200)
    session.expire_all()
    after_cancel = service_ticket_balance(session, refund_member)
    refund_holds = session.scalars(
        select(TicketHold).where(TicketHold.user_id == refund_member)
    ).all()
    check(
        "ingressos",
        "cancelamento devolve hold e restaura saldo sem consumo",
        before_cancel == 95
        and after_cancel == 100
        and all(hold.status == "RELEASED" for hold in refund_holds),
        (
            f"before={before_cancel} after={after_cancel} "
            f"holds={[hold.status for hold in refund_holds]}"
        ),
    )

    # Quadra PÚBLICA: confirmar consome a chave e não cria booking pago.
    public_owner, public_owner_token = make_user(session, sport_format.id, "Dono pública")
    grant_lobby_key(
        session,
        user_id=public_owner,
        source="pass",
        expires_at=NOW + timedelta(days=30),
    )
    session.commit()
    public = api.post(
        "/api/v1/closed-lobbies",
        headers=bearer(public_owner_token),
        json={
            "format_id": str(sport_format.id),
            "court_type": "PUBLIC",
            "payment_split": "OWNER_100",
            "scheduled_start_at": START.isoformat(),
            "duration_minutes": 60,
            "queue_join_mode": "AUTO",
        },
    )
    expect_status("lobby-fechado", "criar AUTO de quadra pública", public, 201)
    public_id = uuid.UUID(public.json()["id"])
    public_member, public_member_token = make_user(session, sport_format.id, "Membro público")
    api.post(
        f"/api/v1/closed-lobbies/{public_id}/join",
        headers=bearer(public_member_token),
    )
    add_public_space(session, sport.id, name="Praça pública", start=START)
    run_poll(api, session, public_id, public_owner_token, [public_member_token], category="PUBLIC")
    public_selected = api.post(
        f"/api/v1/closed-lobbies/{public_id}/court",
        headers=bearer(public_owner_token),
        json={},
    )
    expect_status("lobby-fechado", "confirmar quadra pública", public_selected, 200)
    session.expire_all()
    public_lobby = session.get(ClosedLobby, public_id)
    public_key = session.scalars(
        select(LobbyKey).where(LobbyKey.held_lobby_id == public_id)
    ).first()
    check(
        "lobby-fechado",
        "quadra pública confirma, consome a chave e não cria booking",
        public_lobby is not None
        and public_lobby.status == "CONFIRMED"
        and public_lobby.booking_id is None
        and public_key is not None
        and public_key.status == "CONSUMED",
        (
            f"status={public_lobby.status if public_lobby else None} "
            f"booking={public_lobby.booking_id if public_lobby else None} "
            f"key={public_key.status if public_key else None}"
        ),
    )
    public_cancel = api.post(
        f"/api/v1/closed-lobbies/{public_id}/cancel",
        headers=bearer(public_owner_token),
    )
    expect_status("lobby-fechado", "cancelar lobby público já confirmado", public_cancel, 200)


# ---------------------------------------------------------------------------
# 2. Ingressos: compra bloqueada na beta
# ---------------------------------------------------------------------------


def verify_ticket_purchase_beta(
    api: TestClient, session: Session, sport_format: SportFormat
) -> None:
    user_id, token = make_user(session, sport_format.id, "Comprador beta")
    give_tickets(session, user_id, 7)
    wallet = api.get("/api/v1/me/tickets", headers=bearer(token))
    expect_status("ingressos", "carteira lê saldo dos lotes", wallet, 200)
    check(
        "ingressos",
        "saldo da carteira é 7",
        wallet.status_code == 200 and wallet.json()["balance"] == 7,
        f"balance={wallet.json().get('balance') if wallet.status_code == 200 else None}",
    )
    response = api.post(
        "/api/v1/me/tickets/purchases",
        headers={**bearer(token), "Idempotency-Key": "verify-beta-purchase"},
        json={"pack_code": "pacote_10"},
    )
    expect_status(
        "ingressos",
        "compra bloqueada pela beta",
        response,
        503,
        code="ticket_purchase_disabled",
    )


# ---------------------------------------------------------------------------
# 3. Insígnias
# ---------------------------------------------------------------------------


def verify_insignias(api: TestClient, session: Session, sport_format: SportFormat) -> None:
    user_id, token = make_user(session, sport_format.id, "Insígnia")
    season = session.scalars(select(Season).where(Season.status == "active")).first()
    assert season is not None

    listed = api.get("/api/v1/me/progress/insignias", headers=bearer(token))
    expect_status("insignias", "catálogo completo", listed, 200)
    items = listed.json()["insignias"] if listed.status_code == 200 else []
    check(
        "insignias",
        "7 insígnias, todas bloqueadas no início",
        len(items) == 7
        and all(item["earned"] is False and item["badge_id"] is None for item in items),
        f"count={len(items)} earned={sum(1 for item in items if item['earned'])}",
    )

    # Cria uma insígnia existente mas não conquistada pelo jogador.
    from app.modules.season.models import Badge

    not_owned = Badge(
        code=f"nao-conquistada-{uuid.uuid4().hex[:6]}",
        name="Não conquistada",
        kind="season",
        season_id=season.id,
    )
    session.add(not_owned)
    session.commit()
    equip_blocked = api.put(
        "/api/v1/me/progress/badges/equip",
        headers=bearer(token),
        json={"badge_id": str(not_owned.id), "slot": 1},
    )
    expect_status(
        "insignias",
        "equipar insígnia bloqueada/não conquistada é negado",
        equip_blocked,
        404,
        code="badge_not_owned",
    )

    # Evento real: honra pós-partida concede O Honrado.
    badge = honored_badge(session, season)
    record = award_badge(session, user_id=user_id, badge=badge)
    session.commit()
    after = api.get("/api/v1/me/progress/insignias", headers=bearer(token))
    by_code = {item["code"]: item for item in after.json()["insignias"]}
    check(
        "insignias",
        "evento real de honra desbloqueia O Honrado",
        by_code["o-honrado"]["earned"] is True
        and by_code["o-honrado"]["badge_id"] == str(record.badge_id)
        and by_code["trono"]["badge_id"] is None,
        (
            f"o-honrado earned={by_code['o-honrado']['earned']} "
            f"badge={by_code['o-honrado']['badge_id']}"
        ),
    )
    equipped = api.put(
        "/api/v1/me/progress/badges/equip",
        headers=bearer(token),
        json={"badge_id": str(record.badge_id), "slot": 2},
    )
    expect_status("insignias", "equipar no slot 2", equipped, 200)
    slot = equipped.json().get("equipped_slot") if equipped.status_code == 200 else None
    invalid_slot = api.put(
        "/api/v1/me/progress/badges/equip",
        headers=bearer(token),
        json={"badge_id": str(record.badge_id), "slot": 4},
    )
    expect_status("insignias", "slot fora de 1..3 é negado", invalid_slot, 409, code="slot_invalid")
    unequipped = api.delete("/api/v1/me/progress/badges/equip/2", headers=bearer(token))
    expect_status("insignias", "desequipar slot 2", unequipped, 204)
    final = api.get("/api/v1/me/progress/insignias", headers=bearer(token))
    final_item = {item["code"]: item for item in final.json()["insignias"]}["o-honrado"]
    check(
        "insignias",
        "equipar/desequipar reflete nos slots",
        slot == 2 and final_item["equipped_slot"] is None,
        f"equipped_slot={slot} final={final_item['equipped_slot']}",
    )


# ---------------------------------------------------------------------------
# 4. Elos: promoção, queda e tentativa de forçar pelo cliente
# ---------------------------------------------------------------------------


def _make_ranked_match(
    session: Session,
    sport_format: SportFormat,
    user_a: uuid.UUID,
    user_b: uuid.UUID,
    *,
    result: str,
    state: str = "FINALIZED",
) -> Match:
    lobby = Lobby(
        format_id=sport_format.id,
        format_version=1,
        origin="matchmaking",
        mode="ranked",
        status="scheduled",
        court_preference="ANY",
        scheduled_start_at=START,
        scheduled_end_at=START + timedelta(minutes=60),
        duration_minutes=60,
        center_lat=-23.55,
        center_lng=-46.63,
        radius_km=10,
        algorithm_version="level_v1",
    )
    session.add(lobby)
    session.flush()
    match = Match(
        lobby_id=lobby.id,
        state=state,
        scheduled_start_at=START,
        scheduled_end_at=START + timedelta(minutes=60),
        confirmation_deadline=START - timedelta(hours=24),
        check_in_opens_at=START - timedelta(hours=1),
        check_in_deadline=START - timedelta(minutes=30),
        substitution_deadline=START - timedelta(minutes=15),
        final_result=result if state == "FINALIZED" else None,
        finalized_at=START + timedelta(minutes=60) if state == "FINALIZED" else None,
    )
    session.add(match)
    session.flush()
    for user_id, team in ((user_a, 1), (user_b, 2)):
        session.add(
            MatchParticipant(
                match_id=match.id,
                user_id=user_id,
                team=team,
                level="intermediate",
                status="checked_in",
                confirmed_at=NOW,
                checked_in_at=START - timedelta(minutes=10),
            )
        )
    session.flush()
    return match


def _give_rating(
    session: Session,
    user_id: uuid.UUID,
    format_id: uuid.UUID,
    rating: float,
    *,
    matches: int = 10,
) -> None:
    season = session.scalars(select(Season).where(Season.status == "active")).first()
    session.add(
        RatingAccount(
            user_id=user_id,
            format_id=format_id,
            rating=rating,
            rating_deviation=50.0,
            volatility=0.06,
            matches_played=matches,
            last_rated_at=NOW - timedelta(days=1),
            algorithm_version=ALGORITHM_VERSION,
        )
    )
    if season is not None:
        session.add(SeasonPlacement(user_id=user_id, season_id=season.id, matches_played=matches))
    session.commit()


def verify_ratings(api: TestClient, session: Session, sport_format: SportFormat) -> None:
    # Promoção: vencedor a 1799 cruza 1800 e vira DIAMOND.
    winner_id, winner_token = make_user(session, sport_format.id, "Promovido")
    loser_id, _ = make_user(session, sport_format.id, "Adversário")
    _give_rating(session, winner_id, sport_format.id, 1799)
    _give_rating(session, loser_id, sport_format.id, 2200)
    before = api.get(
        f"/api/v1/ratings/me?format_id={sport_format.id}", headers=bearer(winner_token)
    )
    expect_status("elos", "ler divisão antes da vitória", before, 200)
    before_division = before.json()["division"] if before.status_code == 200 else None
    promotion_match = _make_ranked_match(
        session, sport_format, winner_id, loser_id, result="TEAM_1"
    )
    session.commit()
    applied = RatingService(session).apply_match(promotion_match.id, now=NOW)
    session.commit()
    after = api.get(f"/api/v1/ratings/me?format_id={sport_format.id}", headers=bearer(winner_token))
    expect_status("elos", "ler divisão após a vitória", after, 200)
    after_division = after.json()["division"] if after.status_code == 200 else None
    account = session.scalars(
        select(RatingAccount).where(
            RatingAccount.user_id == winner_id,
            RatingAccount.format_id == sport_format.id,
        )
    ).one()
    check(
        "elos",
        "vitória em partida ranqueada promove PLATINUM -> DIAMOND",
        applied.applied == 2
        and before_division == "PLATINUM"
        and after_division == "DIAMOND"
        and account.rating >= 1800,
        (
            f"applied={applied.applied} before={before_division} "
            f"after={after_division} rating={account.rating:.1f}"
        ),
    )

    # Queda: 1801 perde para 2200 e cai abaixo de 1800.
    dropping_id, dropping_token = make_user(session, sport_format.id, "Rebaixado")
    strong_id, _ = make_user(session, sport_format.id, "Forte")
    _give_rating(session, dropping_id, sport_format.id, 1801)
    _give_rating(session, strong_id, sport_format.id, 2200)
    before_drop = api.get(
        f"/api/v1/ratings/me?format_id={sport_format.id}", headers=bearer(dropping_token)
    )
    drop_match = _make_ranked_match(session, sport_format, dropping_id, strong_id, result="TEAM_2")
    session.commit()
    RatingService(session).apply_match(drop_match.id, now=NOW)
    session.commit()
    after_drop = api.get(
        f"/api/v1/ratings/me?format_id={sport_format.id}", headers=bearer(dropping_token)
    )
    drop_account = session.scalars(
        select(RatingAccount).where(
            RatingAccount.user_id == dropping_id,
            RatingAccount.format_id == sport_format.id,
        )
    ).one()
    check(
        "elos",
        "derrota para adversário mais forte rebaixa DIAMOND -> PLATINUM",
        before_drop.json()["division"] == "DIAMOND"
        and after_drop.json()["division"] == "PLATINUM"
        and drop_account.rating < 1800,
        (
            f"before={before_drop.json()['division']} after={after_drop.json()['division']} "
            f"rating={drop_account.rating:.1f}"
        ),
    )

    # Cliente não escreve elo: endpoint não existe e campos extras são ignorados.
    missing = api.get(
        f"/api/v1/ratings/me?format_id={sport_format.id}", headers=bearer(winner_token)
    )
    check(
        "elos",
        "resposta de elo não expõe MMR bruto",
        "rating" not in missing.json() and "rating_deviation" not in missing.json(),
        f"keys={sorted(missing.json().keys())}",
    )
    write_attempt = api.post(
        f"/api/v1/ratings/me?format_id={sport_format.id}",
        headers=bearer(winner_token),
        json={"division": "DIAMOND", "rating": 3000},
    )
    expect_status("elos", "cliente não tem rota de escrita de elo", write_attempt, 405)

    # Resultado relatado com campos forjados não altera a conta.
    report_user_id, report_token = make_user(session, sport_format.id, "Relator")
    opponent_id, _ = make_user(session, sport_format.id, "Oponente")
    in_progress = _make_ranked_match(
        session,
        sport_format,
        report_user_id,
        opponent_id,
        result="TEAM_1",
        state="IN_PROGRESS",
    )
    session.commit()
    rating_before = session.scalars(
        select(RatingAccount).where(
            RatingAccount.user_id == report_user_id,
            RatingAccount.format_id == sport_format.id,
        )
    ).first()
    report = api.post(
        f"/api/v1/matches/{in_progress.id}/result-reports",
        headers={**bearer(report_token), "Idempotency-Key": "verify-forged-rating"},
        json={
            "round": 1,
            "outcome": "TEAM_1",
            "rating": 3000,
            "division": "DIAMOND",
            "mmr": 9999,
        },
    )
    session.expire_all()
    rating_after = session.scalars(
        select(RatingAccount).where(
            RatingAccount.user_id == report_user_id,
            RatingAccount.format_id == sport_format.id,
        )
    ).first()
    check(
        "elos",
        "campos forjados de elo no resultado são ignorados",
        report.status_code in {201, 409, 422} and rating_before is None and rating_after is None,
        (
            f"report_status={report.status_code} code={error_code(report)} "
            f"accounts={rating_before is None}/{rating_after is None}"
        ),
    )


# ---------------------------------------------------------------------------
# 5. Requisitos: Passe de Elite, CEP, REDE, cooldown do avatar
# ---------------------------------------------------------------------------


class FakeCepResolver:
    def resolve_postal_code(self, cep: str) -> PostalCodeLocation:
        return PostalCodeLocation(
            cep=cep,
            street="Praça da Sé",
            neighborhood="Sé",
            city="São Paulo",
            state="SP",
            country="BR",
            lat=-23.55,
            lng=-46.63,
            precision="street",
            source="verify_fake",
        )


class AllowAllModerator:
    def review(self, image: bytes) -> None:
        return None


def _settings_for_avatar(media_root: Path) -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        avatar_upload_enabled=True,
        avatar_change_cooldown_days=5,
        azure_content_safety_endpoint="https://verify.invalid",
        azure_content_safety_key="verify-placeholder",
        media_root=str(media_root),
        token_hash_secret=DEFAULT_TOKEN_HASH_SECRET,
    )


def image_bytes() -> bytes:
    output = BytesIO()
    Image.new("RGB", (900, 600), (20, 120, 200)).save(output, format="PNG")
    return output.getvalue()


def seed_network_sample(
    session: Session,
    sport_format: SportFormat,
    sport: Sport,
    owner_id: uuid.UUID,
) -> VenueSpace:
    venue, space = add_private_space(
        session,
        sport.id,
        name="Rede",
        price_cents=10_000,
        start=START,
    )
    # 5 reservas confirmadas no passado recente para a amostra semanal.
    for index in range(5):
        lobby = ClosedLobby(
            owner_id=owner_id,
            format_id=sport_format.id,
            format_version=1,
            court_type="PRIVATE",
            payment_split="OWNER_100",
            status="CONFIRMED",
            queue_join_mode="CLOSED",
            level="intermediate",
            scheduled_start_at=NOW - timedelta(days=index + 1, hours=2),
            scheduled_end_at=NOW - timedelta(days=index + 1, hours=1),
            duration_minutes=60,
            min_players=2,
            max_players=10,
            venue_id=venue.id,
            space_id=space.id,
            band_code=CHEAPEST,
            court_chooser="SYSTEM",
            court_selected_at=NOW - timedelta(days=index + 2),
        )
        session.add(lobby)
        session.flush()
        session.add(
            Booking(
                closed_lobby_id=lobby.id,
                organization_id=venue.organization_id,
                organization_venue_id=venue.id,
                venue_space_id=space.id,
                created_by=owner_id,
                status="CONFIRMED",
                starts_at=lobby.scheduled_start_at,
                ends_at=lobby.scheduled_end_at,
                price_cents=10_000,
                venue_price_cents=10_000,
                fee_cents=0,
                fee_percent_applied=0,
                total_cents=10_000,
                pricing_version="adr0049_v1",
                tickets_per_seat=5,
                seats=10,
                policy_version="v1",
                cancellation_policy="full_refund_until_confirmed",
                players_per_team=5,
            )
        )
    session.commit()
    return space


def verify_requirements(
    api: TestClient,
    session: Session,
    sport_format: SportFormat,
    sport: Sport,
) -> None:
    user_id, token = make_user(session, sport_format.id, "Sem passe")
    season = session.scalars(select(Season).where(Season.status == "active")).first()
    assert season is not None

    # Sem passe: CEP, rede e estatísticas avançadas negam.
    cep_denied = api.get("/api/v1/geo/postal-codes/01001000", headers=bearer(token))
    expect_status(
        "requisitos", "CEP sem Passe de Elite é negado", cep_denied, 403, code="pass_required"
    )
    network_denied = api.get("/api/v1/network/summary", headers=bearer(token))
    expect_status("requisitos", "REDE responde sem erro", network_denied, 200)
    denied_pass_only = (
        network_denied.json()["pass_only"] if network_denied.status_code == 200 else {}
    )
    check(
        "requisitos",
        "REDE bloqueia bloco pago sem passe",
        denied_pass_only.get("available") is False
        and denied_pass_only.get("reason") == "pass_required",
        f"pass_only={denied_pass_only}",
    )
    courts_denied = api.get("/api/v1/me/stats/courts", headers=bearer(token))
    expect_status(
        "requisitos",
        "estatística por quadra sem passe é negada",
        courts_denied,
        403,
        code="pass_required",
    )
    passport_denied = api.get("/api/v1/me/stats/passport", headers=bearer(token))
    expect_status(
        "requisitos",
        "passaporte sem passe é negado",
        passport_denied,
        403,
        code="pass_required",
    )

    # Nível da trilha paga sem passe é negado.
    from app.modules.season.models import SeasonTrackLevel

    pass_level = session.scalars(
        select(SeasonTrackLevel)
        .where(SeasonTrackLevel.season_id == season.id, SeasonTrackLevel.track == "pass")
        .order_by(SeasonTrackLevel.level.asc())
    ).first()
    assert pass_level is not None
    session.add(
        SeasonProgress(
            user_id=user_id,
            season_id=season.id,
            xp_total=xp_for_level(pass_level.level) + 1000,
            level=pass_level.level,
        )
    )
    session.commit()
    claim_denied = api.post(
        f"/api/v1/me/progress/track/{pass_level.level}/claim",
        headers=bearer(token),
    )
    expect_status(
        "requisitos",
        "recompensa da trilha paga sem passe é negada",
        claim_denied,
        403,
        code="pass_required",
    )

    # Grant do Passe de Elite libera CEP, rede e estatísticas.
    grant = grant_active_season_pass(session, user_id, now=NOW)
    session.commit()
    check(
        "requisitos",
        "grant do Passe de Elite cria passe ativo e entrega tickets",
        grant.season_pass.status == "active" and grant.season_pass.tickets_granted >= 0,
        f"status={grant.season_pass.status} tickets={grant.season_pass.tickets_granted}",
    )
    claim_allowed = api.post(
        f"/api/v1/me/progress/track/{pass_level.level}/claim",
        headers=bearer(token),
    )
    expect_status("requisitos", "com passe, trilha paga libera a recompensa", claim_allowed, 200)
    courts_allowed = api.get("/api/v1/me/stats/courts", headers=bearer(token))
    expect_status("requisitos", "com passe, estatística por quadra libera", courts_allowed, 200)
    passport_allowed = api.get("/api/v1/me/stats/passport", headers=bearer(token))
    expect_status("requisitos", "com passe, passaporte libera", passport_allowed, 200)

    # A amostra de rede precisa existir para o bloco pago ficar disponível.
    owner_id, _ = make_user(session, sport_format.id, "Dono amostra")
    seed_network_sample(session, sport_format, sport, owner_id)
    network_allowed = api.get("/api/v1/network/summary?window_days=7", headers=bearer(token))
    expect_status("requisitos", "com passe, REDE responde", network_allowed, 200)
    pass_only = network_allowed.json()["pass_only"] if network_allowed.status_code == 200 else {}
    check(
        "requisitos",
        "com passe e amostra, bloco pago da REDE libera",
        pass_only.get("available") is True and pass_only.get("reason") is None,
        f"pass_only={pass_only}",
    )

    # CEP liberado: injeta resolver determinístico, sem rede externa.
    api.app.dependency_overrides[get_postal_code_resolver] = lambda: FakeCepResolver()
    cep_allowed = api.get("/api/v1/geo/postal-codes/01001000", headers=bearer(token))
    expect_status("requisitos", "com passe, CEP libera", cep_allowed, 200)
    api.app.dependency_overrides.pop(get_postal_code_resolver, None)

    # Cooldown do avatar: primeira troca livre, segunda imediata negada.
    media_root = Path(tempfile.mkdtemp(prefix="joga-verify-avatar-"))
    storage = LocalPhotoStorage(media_root)
    api.app.dependency_overrides[get_avatar_storage] = lambda: storage
    api.app.dependency_overrides[get_avatar_moderator] = lambda: AllowAllModerator()
    avatar_settings = _settings_for_avatar(media_root)
    original_settings_override = api.app.dependency_overrides.get(get_settings)
    api.app.dependency_overrides[get_settings] = lambda: avatar_settings
    try:
        first = api.post(
            "/api/v1/me/avatar",
            headers=bearer(token),
            files={"file": ("avatar.png", image_bytes(), "image/png")},
        )
        expect_status("requisitos", "primeiro avatar é aceito", first, 200)
        second = api.post(
            "/api/v1/me/avatar",
            headers=bearer(token),
            files={"file": ("avatar.png", image_bytes(), "image/png")},
        )
        expect_status(
            "requisitos",
            "segunda troca dentro do cooldown é negada",
            second,
            429,
            code="avatar_change_cooldown",
        )
    finally:
        api.app.dependency_overrides.pop(get_avatar_storage, None)
        api.app.dependency_overrides.pop(get_avatar_moderator, None)
        if original_settings_override is None:
            api.app.dependency_overrides.pop(get_settings, None)
        else:
            api.app.dependency_overrides[get_settings] = original_settings_override
        shutil.rmtree(media_root, ignore_errors=True)


def main() -> int:
    database_url = os.environ.get("JOGA_DATABASE_URL", "")
    if not database_url:
        raise SystemExit("JOGA_DATABASE_URL não definido.")
    assert_db_name(database_url)

    engine = create_engine(database_url, pool_pre_ping=True)
    session = Session(engine, expire_on_commit=False)
    reset_database(session)
    sport, sport_format = seed_base(session)

    app = create_app()

    def override_session() -> Any:
        yield session

    app.dependency_overrides[get_session] = override_session
    with TestClient(app) as api:
        verify_matchmaking_lobby(api, session, sport_format)
        verify_closed_lobbies(api, session, sport_format, sport)
        verify_ticket_purchase_beta(api, session, sport_format)
        verify_insignias(api, session, sport_format)
        verify_ratings(api, session, sport_format)
        verify_requirements(api, session, sport_format, sport)

    failures = [item for item in CHECKS if not item.passed]
    print("\n" + "=" * 100)
    print(f"RESULTADO: {len(CHECKS) - len(failures)}/{len(CHECKS)} verificações passaram")
    print("=" * 100)
    for item in CHECKS:
        mark = "PASS" if item.passed else "FAIL"
        print(f"{mark:4} | {item.area:14} | {item.name} | {item.evidence}")
    if failures:
        print("\nFALHAS:")
        for item in failures:
            print(f"- {item.area} :: {item.name} :: {item.evidence}")
    session.close()
    engine.dispose()
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
