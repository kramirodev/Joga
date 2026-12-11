"""XP, nível, tier e streak (ADR 0043).

Regras:
- XP é igual para todos e nunca comprado;
- o nível é derivado do XP total da temporada;
- o nível de temporada reseta na virada;
- a streak é de vitórias e zera com derrota, empate ou semana sem jogar.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.finance.events import record_event
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.lobby_keys.service import grant as grant_lobby_key
from app.modules.season.models import (
    Badge,
    MissionProgress,
    PlayerBadge,
    PlayerItem,
    Season,
    SeasonClaim,
    SeasonItem,
    SeasonProgress,
    SeasonRules,
    SeasonTrackLevel,
    WinStreak,
    XpEvent,
)
from app.modules.tickets.service import grant

XP_PER_LEVEL = 150
MAX_LEVEL = 30
TIERS: tuple[tuple[int, str], ...] = ((20, "ouro"), (10, "prata"), (0, "bronze"))
# Cortes da trilha curta: 8 níveis → 1–2 bronze, 3–5 prata, 6–8 ouro.
SHORT_TRACK_TIERS: tuple[tuple[int, str], ...] = ((6, "ouro"), (3, "prata"), (0, "bronze"))

# Teto diário padrão das temporadas sem ``season_rules`` (especificação de
# dados financeiros §2.4/§2.5). Admin fica fora: é ajuste operacional, não
# progressão. O dia é o de America/Sao_Paulo, como a exibição do produto.
DAILY_XP_CAP = 1_000
XP_CAP_EXEMPT_SOURCES = frozenset({"admin"})
XP_DAY_ZONE = ZoneInfo("America/Sao_Paulo")

# Trilha curta a partir de 2027-Q1: 8 níveis, 300 XP por nível (2.400 no total)
# e teto de 500 XP por dia. Temporadas anteriores (2026-Q4 inclusive) seguem a
# trilha legada de 30 níveis e o teto de 1.000.
SEASON_RULES_V2_FROM = datetime(2027, 1, 1, tzinfo=UTC)
SHORT_TRACK_LEVELS = 8
SHORT_TRACK_XP_PER_LEVEL = 300
SHORT_TRACK_TOTAL_XP = SHORT_TRACK_LEVELS * SHORT_TRACK_XP_PER_LEVEL
SHORT_TRACK_DAILY_XP_CAP = 500


class SeasonError(Exception):
    """Erro de temporada."""


class SeasonNotFound(SeasonError):
    """Nenhuma temporada ativa."""


class XpConflict(SeasonError):
    """Chave de idempotência reutilizada com efeito diferente."""


def level_for(
    xp_total: int,
    *,
    xp_per_level: int = XP_PER_LEVEL,
    max_level: int = MAX_LEVEL,
) -> int:
    """Nível do XP total. Sem regra explícita, usa o formato legado."""

    return min(max_level, max(0, xp_total) // max(1, xp_per_level))


def xp_for_level(
    level: int,
    *,
    xp_per_level: int = XP_PER_LEVEL,
    max_level: int = MAX_LEVEL,
) -> int:
    return min(level, max_level) * xp_per_level


def rules_for(session: Session, season: Season) -> SeasonRules | None:
    """Regra de progressão da temporada; ``None`` na trilha legada."""

    return session.get(SeasonRules, season.id)


def progress_rules(rules: SeasonRules | None) -> tuple[int, int]:
    """(XP por nível, total de níveis) efetivos da temporada."""

    if rules is None:
        return XP_PER_LEVEL, MAX_LEVEL
    return max(1, rules.total_xp // rules.levels_count), rules.levels_count


def daily_cap_for(rules: SeasonRules | None) -> int:
    """Teto diário de XP da temporada, com o legado como fallback."""

    return rules.daily_xp_cap if rules is not None else DAILY_XP_CAP


def ensure_season_rules(session: Session, season: Season) -> SeasonRules | None:
    """Garante a regra da trilha curta nas temporadas do novo formato.

    Idempotente. Temporadas que começam antes de 2027-Q1 continuam sem linha de
    ``season_rules`` e preservam a trilha de 30 níveis e o teto de 1.000.
    """

    rules = rules_for(session, season)
    if rules is not None:
        return rules
    if ensure_utc(season.starts_at) < SEASON_RULES_V2_FROM:
        return None
    try:
        with session.begin_nested():
            rules = SeasonRules(
                season_id=season.id,
                daily_xp_cap=SHORT_TRACK_DAILY_XP_CAP,
                total_xp=SHORT_TRACK_TOTAL_XP,
                levels_count=SHORT_TRACK_LEVELS,
            )
            session.add(rules)
    except IntegrityError:
        return rules_for(session, season)
    return rules


def tier_for(level: int, *, rules: SeasonRules | None = None) -> str:
    """Divisão de exibição do nível, com cortes proporcionais na trilha curta.

    A trilha legada mantém 10/20 (prata/ouro); a de 8 níveis usa 3/6, para que
    os níveis 1–2 sejam bronze, 3–5 prata e 6–8 ouro.
    """

    tiers = (
        SHORT_TRACK_TIERS
        if rules is not None and rules.levels_count == SHORT_TRACK_LEVELS
        else TIERS
    )
    for floor, name in tiers:
        if level >= floor:
            return name
    return tiers[-1][1]


def week_start(moment: datetime) -> date:
    return moment.date() - timedelta(days=moment.isoweekday() - 1)


def quarter_bounds(now: datetime) -> tuple[int, datetime, datetime]:
    quarter = (now.month - 1) // 3 + 1
    start_month = 3 * (quarter - 1) + 1
    starts = datetime(now.year, start_month, 1, tzinfo=UTC)
    if start_month == 10:
        ends = datetime(now.year + 1, 1, 1, tzinfo=UTC)
    else:
        ends = datetime(now.year, start_month + 3, 1, tzinfo=UTC)
    return quarter, starts, ends


def seed_current_season(session: Session, now: datetime | None = None) -> Season:
    """Garante a temporada do trimestre corrente e suas regras. Idempotente."""

    moment = now or utcnow()
    quarter, starts, ends = quarter_bounds(moment)
    code = f"{moment.year}-Q{quarter}"
    season = session.scalars(select(Season).where(Season.code == code)).first()
    if season is not None:
        ensure_season_rules(session, season)
        return season
    season = Season(code=code, starts_at=starts, ends_at=ends, status="active")
    session.add(season)
    session.flush()
    ensure_season_rules(session, season)
    return season


def active_season(session: Session, now: datetime) -> Season:
    season = session.scalars(
        select(Season)
        .where(
            Season.status == "active",
            Season.starts_at <= now,
            Season.ends_at > now,
        )
        .order_by(Season.starts_at.desc())
        .limit(1)
    ).first()
    if season is None:
        raise SeasonNotFound
    return season


def close_expired_season(session: Session, now: datetime | None = None) -> Season | None:
    """Fecha a temporada vencida e abre a do trimestre seguinte.

    O reset da divisão é suave: o rating interno persiste e a nova temporada
    começa com contagem de colocação zerada (ADR 0045 §1.6). Desde a fase D do
    OP (ADR 0092 §2.7), o mesmo fechamento aplica a regressão de 25% do MMR e
    zera o OP da nova temporada, sem apagar o histórico.
    """

    moment = now or utcnow()
    # A trava serializa dois workers de fechamento e conversa com a trava de
    # temporada usada pela finalização de partida (OpService.apply_match).
    active = list(
        session.scalars(select(Season).where(Season.status == "active").with_for_update())
    )
    expired = [item for item in active if ensure_utc(item.ends_at) <= moment]
    if not expired:
        return None
    closed = expired[0]
    closed.status = "closed"
    following = seed_current_season(session, moment)
    seed_season_track(session, following)
    session.flush()
    _record_season_closed(session, closed, following, moment)
    # Import local: o serviço de OP lê a temporada ativa deste módulo.
    from app.modules.op.service import OpService

    OpService(session).reset_season(
        previous_season_id=closed.id,
        season_id=following.id,
        now=moment,
    )
    session.flush()
    return following


def _season_close_metadata(
    session: Session, closed: Season, following: Season, moment: datetime
) -> dict[str, object]:
    """Agregados do fechamento, sem PII: só contagens e somas por temporada."""

    participants = session.scalar(
        select(func.count())
        .select_from(SeasonProgress)
        .where(SeasonProgress.season_id == closed.id)
    )
    xp_total = session.scalar(
        select(func.coalesce(func.sum(SeasonProgress.xp_total), 0)).where(
            SeasonProgress.season_id == closed.id
        )
    )
    claims = session.scalar(
        select(func.count()).select_from(SeasonClaim).where(SeasonClaim.season_id == closed.id)
    )
    free_tickets = session.scalar(
        select(func.coalesce(func.sum(SeasonTrackLevel.free_tickets), 0))
        .select_from(SeasonClaim)
        .join(
            SeasonTrackLevel,
            and_(
                SeasonTrackLevel.season_id == SeasonClaim.season_id,
                SeasonTrackLevel.level == SeasonClaim.level,
            ),
        )
        .where(SeasonClaim.season_id == closed.id)
    )
    return {
        "season": closed.code,
        "starts_at": ensure_utc(closed.starts_at).isoformat(),
        "ends_at": ensure_utc(closed.ends_at).isoformat(),
        "closed_at": ensure_utc(moment).isoformat(),
        "participants": int(participants or 0),
        "xp_total": int(xp_total or 0),
        "claims": int(claims or 0),
        "free_tickets": int(free_tickets or 0),
        "following_season": following.code,
    }


def _record_season_closed(
    session: Session, closed: Season, following: Season, moment: datetime
) -> None:
    record_event(
        session,
        "season.closed",
        ref_type="season",
        ref_id=closed.id,
        occurred_at=moment,
        metadata=_season_close_metadata(session, closed, following, moment),
        source="worker",
        dedupe_key=f"season.closed:{closed.id}",
    )


def progress_for(session: Session, user_id: uuid.UUID, season: Season) -> SeasonProgress:
    record = session.get(SeasonProgress, (user_id, season.id))
    if record is None:
        record = SeasonProgress(user_id=user_id, season_id=season.id, xp_total=0, level=0)
        session.add(record)
        session.flush()
    return record


def get_progress(session: Session, user_id: uuid.UUID, season: Season) -> SeasonProgress | None:
    """Leitura sem criar linha: a projeção nasce no primeiro XP."""

    return session.get(SeasonProgress, (user_id, season.id))


def xp_day(moment: datetime) -> date:
    """Dia de calendário do produto (America/Sao_Paulo) para o teto diário."""

    return ensure_utc(moment).astimezone(XP_DAY_ZONE).date()


def _xp_day_bounds(day: date) -> tuple[datetime, datetime]:
    starts = datetime.combine(day, time.min, tzinfo=XP_DAY_ZONE).astimezone(UTC)
    ends = datetime.combine(day + timedelta(days=1), time.min, tzinfo=XP_DAY_ZONE).astimezone(UTC)
    return starts, ends


def daily_xp_earned(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    day: date,
) -> int:
    """XP já creditado no dia, somado do ledger append-only."""

    starts, ends = _xp_day_bounds(day)
    total = session.scalar(
        select(func.coalesce(func.sum(XpEvent.amount), 0)).where(
            XpEvent.user_id == user_id,
            XpEvent.season_id == season.id,
            XpEvent.created_at >= starts,
            XpEvent.created_at < ends,
        )
    )
    return int(total or 0)


def _record_xp_capped(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    day: date,
    xp_gross: int,
    xp_credited: int,
    cap: int,
    source: str,
    occurred_at: datetime,
) -> None:
    """Registra uma única vez por jogador/temporada/dia que o teto foi batido."""

    record_event(
        session,
        "xp.capped",
        user_id=user_id,
        ref_type="season",
        ref_id=season.id,
        occurred_at=occurred_at,
        metadata={
            "day": day.isoformat(),
            "season": season.code,
            "xp_gross": xp_gross,
            "xp_credited": xp_credited,
            "cap": cap,
            "source": source,
        },
        dedupe_key=f"xp.capped:{season.id}:{user_id}:{day.isoformat()}",
    )


def award_xp(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    amount: int,
    source: str,
    idempotency_key: str,
    ref_type: str | None = None,
    ref_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> SeasonProgress:
    """Credita XP uma única vez por chave e atualiza a projeção.

    O teto diário da temporada (``season_rules.daily_xp_cap``, ou o legado
    ``DAILY_XP_CAP``) limita o XP creditado; o excedente não vira linha em
    ``xp_events`` e a primeira tentativa acima do teto emite ``xp.capped`` com o
    bruto e o creditado do dia. ``admin`` fica fora do teto.
    """

    if amount <= 0:
        raise SeasonError("amount_invalid")
    rules = rules_for(session, season)
    cap = daily_cap_for(rules)
    xp_per_level, max_level = progress_rules(rules)
    moment = ensure_utc(now or utcnow())
    existing = session.scalars(
        select(XpEvent).where(XpEvent.idempotency_key == idempotency_key)
    ).first()
    if existing is not None:
        if existing.user_id != user_id:
            raise XpConflict("idempotency_key_reused")
        if existing.amount == amount:
            return progress_for(session, user_id, season)
        # Retry de um crédito que foi parcialmente barrado pelo teto: não é
        # conflito, porque o valor persistido é o creditado, não o solicitado.
        if (
            existing.amount < amount
            and source not in XP_CAP_EXEMPT_SOURCES
            and daily_xp_earned(
                session,
                user_id=user_id,
                season=season,
                day=xp_day(moment),
            )
            >= cap
        ):
            return progress_for(session, user_id, season)
        raise XpConflict("idempotency_key_reused")

    record = progress_for(session, user_id, season)
    day = xp_day(moment)
    credited = amount
    if source not in XP_CAP_EXEMPT_SOURCES:
        earned = daily_xp_earned(session, user_id=user_id, season=season, day=day)
        remaining = max(0, cap - earned)
        credited = min(amount, remaining)
        if credited < amount:
            _record_xp_capped(
                session,
                user_id=user_id,
                season=season,
                day=day,
                xp_gross=earned + amount,
                xp_credited=earned + credited,
                cap=cap,
                source=source,
                occurred_at=moment,
            )

    if credited > 0:
        session.add(
            XpEvent(
                user_id=user_id,
                season_id=season.id,
                source=source,
                amount=credited,
                ref_type=ref_type,
                ref_id=ref_id,
                idempotency_key=idempotency_key,
                created_at=moment,
            )
        )
        record.xp_total += credited
        record.level = level_for(record.xp_total, xp_per_level=xp_per_level, max_level=max_level)
    try:
        session.flush()
    except IntegrityError as exc:
        raise XpConflict("idempotency_key_reused") from exc
    return record


def streak_for(session: Session, user_id: uuid.UUID) -> WinStreak:
    record = session.get(WinStreak, user_id)
    if record is None:
        record = WinStreak(user_id=user_id, current_wins=0, best_wins=0)
        session.add(record)
        session.flush()
    return record


def effective_streak(record: WinStreak, today: datetime) -> int:
    """A semana corrente ainda aberta não zera; uma semana inteira sem jogar, sim."""

    if record.last_match_week is None:
        return 0
    current_week = week_start(today)
    if record.last_match_week < current_week - timedelta(days=7):
        return 0
    return record.current_wins


def record_match_result(
    session: Session,
    user_id: uuid.UUID,
    *,
    match_id: uuid.UUID,
    won: bool,
    played_at: datetime,
) -> WinStreak:
    """Atualiza a streak: vitória soma, empate/derrota zeram, semana vazia zera."""

    record = streak_for(session, user_id)
    if record.last_match_id == match_id:
        return record
    week = week_start(played_at)
    if record.last_match_week is not None and record.last_match_week < week - timedelta(days=7):
        record.current_wins = 0
    if won:
        record.current_wins += 1
        record.best_wins = max(record.best_wins, record.current_wins)
    else:
        record.current_wins = 0
    record.last_match_week = week
    record.last_match_id = match_id
    session.flush()
    return record


# -- trilha, itens e insígnias (14D.8) -----------------------------------

# Sete itens por temporada, distribuídos pela trilha (ADR 0043 §5).
TRACK_ITEMS: tuple[tuple[int, str, str, str, str], ...] = (
    (4, "q4_emote_joinha", "Emote Joinha", "emote", "free"),
    (8, "q4_headband", "Faixa de Cabeça", "accessory", "free"),
    (12, "q4_entry_bolt", "Ícone Relâmpago", "entry_icon", "pass"),
    (17, "q4_emote_clap", "Emote Palmas", "emote", "free"),
    (21, "q4_lobby_smoke", "Entrada Fumaça", "lobby_animation", "pass"),
    (26, "q4_glasses", "Óculos Escuros", "accessory", "pass"),
    (30, "q4_badge_season", "Insígnia da Temporada", "badge", "free"),
)

FREE_TICKET_LEVELS = (5, 10, 15, 20, 25, 30)
LOBBY_KEY_LEVELS = (12, 20, 28)

# Mapa da trilha curta (8 níveis), proposta da coordenação para revisão do
# dono. Cada linha é (índice em ``TRACK_ITEMS``, ingressos grátis, chaves de
# lobby) do nível 1 ao 8.
# Os sete itens mantêm a ordem original; nenhum item, arte ou copy é novo.
SHORT_TRACK_REWARDS: tuple[tuple[int | None, int, int], ...] = (
    (None, 1, 0),  # N1: 1 ingresso
    (0, 0, 0),  # N2: Emote Joinha
    (1, 0, 1),  # N3: Faixa de Cabeça + 1 chave
    (2, 0, 0),  # N4: Ícone Relâmpago (passe)
    (3, 1, 0),  # N5: Emote Palmas + 1 ingresso
    (4, 0, 1),  # N6: Entrada Fumaça (passe) + 1 chave
    (5, 2, 0),  # N7: Óculos Escuros (passe) + 2 ingressos
    (6, 0, 1),  # N8: Insígnia da Temporada + 1 chave
)
MAX_EQUIPPED_BADGES = 3


class ClaimError(SeasonError):
    """Recompensa indisponível ou já reivindicada."""


def ensure_badge(
    session: Session,
    *,
    code: str,
    name: str,
    kind: str,
    season_id: uuid.UUID | None = None,
    artwork_ref: str | None = None,
) -> Badge:
    """Cria a insígnia sob demanda e devolve a existente pelo código. Idempotente.

    O INSERT roda em savepoint: se outra transação criar o mesmo ``code`` entre
    o select e o insert, o erro de unicidade desfaz só o savepoint e a leitura
    seguinte devolve a insígnia vencedora.
    """

    badge = session.scalars(select(Badge).where(Badge.code == code)).first()
    if badge is not None:
        return badge
    try:
        with session.begin_nested():
            badge = Badge(
                code=code,
                name=name,
                kind=kind,
                season_id=season_id,
                artwork_ref=artwork_ref,
            )
            session.add(badge)
    except IntegrityError:
        current = session.scalars(select(Badge).where(Badge.code == code)).first()
        if current is None:
            raise
        return current
    return badge


def season_badge_code(season: Season) -> str:
    return f"season_{season.code.lower().replace('-', '_')}"


def honored_badge_code(season: Season) -> str:
    return f"honored_{season.code.lower().replace('-', '_')}"


def season_badge(session: Session, season: Season) -> Badge:
    code = season_badge_code(season)
    return ensure_badge(
        session,
        code=code,
        name=f"Temporada {season.code}",
        kind="season",
        season_id=season.id,
        artwork_ref=f"placeholder/{code}",
    )


def honored_badge(session: Session, season: Season) -> Badge:
    """Insígnia O Honrado da temporada: criada só quando alguém é elegível."""

    return ensure_badge(
        session,
        code=honored_badge_code(season),
        name="O Honrado",
        kind="season",
        season_id=season.id,
        artwork_ref="insignias/o-honrado",
    )


def seed_season_track(session: Session, season: Season) -> None:
    """Cria itens, insígnia e os degraus da temporada. Idempotente.

    Temporadas com ``season_rules.levels_count = 8`` recebem a trilha curta
    (300 XP por nível, 2.400 no total); as demais preservam a trilha legada de
    30 níveis e 150 XP por nível.
    """

    rules = ensure_season_rules(session, season)

    existing_items = set(session.scalars(select(SeasonItem.code)).all())
    for _level, code, name, category, _track in TRACK_ITEMS:
        if code in existing_items:
            continue
        session.add(
            SeasonItem(
                season_id=season.id,
                code=code,
                name=name,
                category=category,
                artwork_ref=f"placeholder/{code}",
            )
        )
    session.flush()

    season_badge(session, season)

    if rules is not None and rules.levels_count == SHORT_TRACK_LEVELS:
        rewards = [
            (
                TRACK_ITEMS[item_index][1] if item_index is not None else None,
                TRACK_ITEMS[item_index][4] if item_index is not None else "free",
                free_tickets,
                lobby_keys,
            )
            for item_index, free_tickets, lobby_keys in SHORT_TRACK_REWARDS
        ]
        levels_count = SHORT_TRACK_LEVELS
        xp_per_level = max(1, rules.total_xp // rules.levels_count)
    else:
        items_by_level = {level: (code, track) for level, code, _n, _c, track in TRACK_ITEMS}
        rewards = []
        for level in range(1, MAX_LEVEL + 1):
            entry = items_by_level.get(level)
            rewards.append(
                (
                    entry[0] if entry else None,
                    entry[1] if entry else "free",
                    1 if level in FREE_TICKET_LEVELS else 0,
                    1 if level in LOBBY_KEY_LEVELS else 0,
                )
            )
        levels_count = MAX_LEVEL
        xp_per_level = XP_PER_LEVEL

    existing_levels = set(
        session.execute(
            select(SeasonTrackLevel.level).where(SeasonTrackLevel.season_id == season.id)
        ).all()
    )
    for level in range(1, levels_count + 1):
        if (level,) in existing_levels:
            continue
        item_code, track_value, free_tickets, lobby_keys = rewards[level - 1]
        session.add(
            SeasonTrackLevel(
                season_id=season.id,
                level=level,
                xp_required=level * xp_per_level,
                item_code=item_code,
                free_tickets=free_tickets,
                lobby_keys=lobby_keys,
                track=track_value,
            )
        )
    session.flush()


def track_for(session: Session, season: Season) -> list[SeasonTrackLevel]:
    return list(
        session.scalars(
            select(SeasonTrackLevel)
            .where(SeasonTrackLevel.season_id == season.id)
            .order_by(SeasonTrackLevel.level.asc())
        ).all()
    )


def claimed_levels(session: Session, user_id: uuid.UUID, season: Season) -> set[int]:
    return {
        row[0]
        for row in session.execute(
            select(SeasonClaim.level).where(
                SeasonClaim.user_id == user_id,
                SeasonClaim.season_id == season.id,
            )
        ).all()
    }


def claim_level(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    level: int,
    has_pass: bool = False,
) -> tuple[SeasonClaim, str | None, int]:
    """Reivindica a recompensa do nível. Idempotente por (usuário, temporada, nível)."""

    row = session.get(SeasonTrackLevel, (season.id, level))
    if row is None:
        raise ClaimError("level_not_found")

    existing = session.get(SeasonClaim, (user_id, season.id, level))
    if existing is not None:
        return existing, row.item_code, row.free_tickets

    progress = get_progress(session, user_id, season)
    xp_total = progress.xp_total if progress else 0
    if xp_total < row.xp_required:
        raise ClaimError("level_locked")
    if row.track == "pass" and not has_pass:
        raise ClaimError("pass_required")

    claim = SeasonClaim(user_id=user_id, season_id=season.id, level=level)
    session.add(claim)

    if row.item_code:
        item = session.scalars(select(SeasonItem).where(SeasonItem.code == row.item_code)).first()
        if item is not None and item.category == "badge":
            badge = session.scalars(
                select(Badge).where(Badge.code == season_badge_code(season))
            ).first()
            if badge is not None:
                award_badge(session, user_id=user_id, badge=badge)
        elif item is not None:
            already = session.scalars(
                select(PlayerItem).where(
                    PlayerItem.user_id == user_id,
                    PlayerItem.item_code == item.code,
                )
            ).first()
            if already is None:
                session.add(PlayerItem(user_id=user_id, item_code=item.code, season_id=season.id))

    if row.free_tickets:
        grant(
            session,
            user_id,
            row.free_tickets,
            source="free_level",
            idempotency_key=f"free_level:{season.id}:{level}:{user_id}",
            ref_type="season_level",
            ref_id=season.id,
            expires_at=ensure_utc(season.ends_at),
        )

    # A Chave de Lobby só nasce com passe ativo no momento do claim; sem passe
    # o nível continua claimável pelo reward normal, apenas não gera chave.
    if row.lobby_keys and has_pass:
        for _ in range(row.lobby_keys):
            grant_lobby_key(
                session,
                user_id=user_id,
                source="pass",
                season_id=season.id,
                source_ref=f"level:{level}",
                expires_at=ensure_utc(season.ends_at),
            )

    record_event(
        session,
        "claim.granted",
        user_id=user_id,
        ref_type="season",
        ref_id=season.id,
        metadata={
            "season": season.code,
            "track": row.track,
            "level": level,
            "item_code": row.item_code,
            "free_tickets": row.free_tickets,
            "lobby_keys": row.lobby_keys if has_pass else 0,
        },
        dedupe_key=f"claim.granted:{user_id}:{season.id}:{level}",
    )
    session.flush()
    return claim, row.item_code, row.free_tickets


def award_badge(session: Session, *, user_id: uuid.UUID, badge: Badge) -> PlayerBadge:
    existing = session.scalars(
        select(PlayerBadge).where(
            PlayerBadge.user_id == user_id,
            PlayerBadge.badge_id == badge.id,
        )
    ).first()
    if existing is not None:
        return existing
    try:
        with session.begin_nested():
            record = PlayerBadge(user_id=user_id, badge_id=badge.id)
            session.add(record)
    except IntegrityError:
        current = session.scalars(
            select(PlayerBadge).where(
                PlayerBadge.user_id == user_id,
                PlayerBadge.badge_id == badge.id,
            )
        ).first()
        if current is None:
            raise
        return current
    return record


def equip_badge(
    session: Session,
    *,
    user_id: uuid.UUID,
    badge_id: uuid.UUID,
    slot: int,
) -> PlayerBadge:
    """Equipa a insígnia em um dos três espaços do perfil."""

    if not 1 <= slot <= MAX_EQUIPPED_BADGES:
        raise ClaimError("slot_invalid")
    record = session.scalars(
        select(PlayerBadge).where(
            PlayerBadge.user_id == user_id,
            PlayerBadge.badge_id == badge_id,
        )
    ).first()
    if record is None:
        raise ClaimError("badge_not_owned")

    occupied = session.scalars(
        select(PlayerBadge).where(
            PlayerBadge.user_id == user_id,
            PlayerBadge.equipped_slot == slot,
            PlayerBadge.badge_id != badge_id,
        )
    ).first()
    if occupied is not None:
        occupied.equipped_slot = None
    record.equipped_slot = slot
    session.flush()
    return record


def unequip_badge(session: Session, *, user_id: uuid.UUID, slot: int) -> PlayerBadge | None:
    """Libera um dos três espaços do perfil.

    Idempotente: espaço vazio (ou que nunca foi ocupado) não é erro. Um slot
    fora de 1..3 não é um espaço do perfil e responde como recurso inexistente.
    """

    if not 1 <= slot <= MAX_EQUIPPED_BADGES:
        raise ClaimError("slot_not_found")
    record = session.scalars(
        select(PlayerBadge).where(
            PlayerBadge.user_id == user_id,
            PlayerBadge.equipped_slot == slot,
        )
    ).first()
    if record is None:
        return None
    record.equipped_slot = None
    session.flush()
    return record


def list_badges(session: Session, user_id: uuid.UUID) -> list[tuple[PlayerBadge, Badge]]:
    rows = session.execute(
        select(PlayerBadge, Badge)
        .join(Badge, Badge.id == PlayerBadge.badge_id)
        .where(PlayerBadge.user_id == user_id)
        .order_by(PlayerBadge.awarded_at.desc())
    ).all()
    return [(row[0], row[1]) for row in rows]


# -- missões e gancho de partida (14D.9) ---------------------------------

# Missões semanais: alvo e XP. As três premiam comportamento que o produto quer.
MISSION_DEFINITIONS: dict[str, tuple[int, int]] = {
    "play_one": (1, 40),
    "new_venue": (1, 40),
    "on_time_checkin": (1, 40),
}

MATCH_XP = 100
NEW_VENUE_XP = 50


def record_mission(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    week: date,
    code: str,
    now: datetime | None = None,
) -> MissionProgress | None:
    """Avança uma missão semanal e credita o XP na conclusão."""

    definition = MISSION_DEFINITIONS.get(code)
    if definition is None:
        return None
    target, xp_reward = definition
    moment = now or utcnow()

    row = session.get(MissionProgress, (user_id, season.id, week, code))
    if row is None:
        row = MissionProgress(
            user_id=user_id,
            season_id=season.id,
            week_start=week,
            mission_code=code,
            progress=0,
        )
        session.add(row)
    if row.completed_at is not None:
        return row

    row.progress += 1
    if row.progress >= target:
        row.completed_at = moment
        award_xp(
            session,
            user_id=user_id,
            season=season,
            amount=xp_reward,
            source="mission",
            idempotency_key=f"mission:{season.id}:{week.isoformat()}:{code}:{user_id}",
            ref_type="mission",
            ref_id=season.id,
        )
    session.flush()
    return row


def award_match_xp(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    booking_id: uuid.UUID,
) -> SeasonProgress:
    """100 XP por partida concluída. Idempotente por reserva e jogador."""

    return award_xp(
        session,
        user_id=user_id,
        season=season,
        amount=MATCH_XP,
        source="match",
        idempotency_key=f"match:{booking_id}:{user_id}",
        ref_type="booking",
        ref_id=booking_id,
    )


def award_new_venue_xp(
    session: Session,
    *,
    user_id: uuid.UUID,
    season: Season,
    space_id: uuid.UUID,
) -> SeasonProgress:
    """50 XP pela primeira partida em uma quadra. Idempotente por quadra."""

    return award_xp(
        session,
        user_id=user_id,
        season=season,
        amount=NEW_VENUE_XP,
        source="new_venue",
        idempotency_key=f"venue:{space_id}:{user_id}",
        ref_type="venue",
        ref_id=space_id,
    )


def missions_for(
    session: Session, *, user_id: uuid.UUID, season: Season, week: date
) -> list[MissionProgress]:
    return list(
        session.scalars(
            select(MissionProgress)
            .where(
                MissionProgress.user_id == user_id,
                MissionProgress.season_id == season.id,
                MissionProgress.week_start == week,
            )
            .order_by(MissionProgress.mission_code.asc())
        ).all()
    )
