"""Serviço de fila e formação transacional de lobbies."""

from __future__ import annotations

import random
import secrets
import uuid
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, cast

from sqlalchemy import and_, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from app.modules.analytics.events import (
    LOBBY_CREATED,
    MATCH_CREATED,
    QUEUE_CANCELLED,
    QUEUE_EXPIRED,
    QUEUE_JOINED,
    QUEUE_MATCHED,
    QUEUE_UPDATED,
    AnalyticsRecorder,
    waited_seconds,
)
from app.modules.closed_lobbies.models import ClosedLobby, ClosedLobbyParticipant
from app.modules.closed_lobbies.service import ClosedLobbyError, ClosedLobbyService
from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.matches.service import create_match_for_lobby
from app.modules.matchmaking.models import Lobby, LobbyParticipant, MatchmakingRun, QueueEntry
from app.modules.matchmaking.policy import (
    AvailabilityWindow,
    Candidate,
    MeetingRegion,
    RatingBalanceError,
    RegionPoint,
    balance_teams,
    balance_teams_by_rating,
    casual_rating_span,
    court_intersection,
    meeting_region,
    overlaps,
    select_start,
    windows_cover,
)
from app.modules.profile.models import (
    COURT_PREFERENCES,
    Availability,
    SportFormat,
    UserRegion,
    UserSportProfile,
)
from app.modules.ratings.casual import casual_initial_rating
from app.modules.ratings.models import CasualRatingAccount, RatingAccount, TrustAccount
from app.modules.ratings.trust import TrustService, trust_band

MMR_ALGORITHM_VERSION = "mmr_v1"
MAX_RANKED_TEAM_SPAN = 800.0


class QueueError(Exception):
    """Erro base da fila de matchmaking."""


class InvalidMode(QueueError):
    """Modo de partida desconhecido."""


class InvalidFormat(QueueError):
    """Formato inexistente ou inativo."""


class ProfileSportRequired(QueueError):
    """Usuário não configurou nível e quadra para o formato.

    A fila não escolhe mais nível nem quadra: ambos vêm do perfil esportivo.
    Sem perfil para o formato não há default a inventar, então a entrada é
    recusada com ``profile_sport_required``.
    """


class RegionRequired(QueueError):
    """Usuário não definiu região de busca."""


class AlreadyQueued(QueueError):
    """Já existe entrada ativa para o mesmo usuário, formato e modo."""


class DuplicateSelection(QueueError):
    """Par ``(format_id, mode)`` repetido na seleção explícita."""


class InvalidCourtPreference(QueueError):
    """Preferência de quadra fora de ``PUBLIC_ONLY``/``PRIVATE_ONLY``/``ANY``."""


class RankedRestricted(QueueError):
    """Trust Factor restringe temporariamente a fila ranqueada."""


@dataclass(frozen=True)
class RunResult:
    run_id: uuid.UUID
    entries_expired: int
    lobbies_formed: int


@dataclass(frozen=True)
class Formation:
    court: str
    region: MeetingRegion
    start: datetime


class MatchmakingService:
    """Orquestra fila, compatibilidade e criação do lobby."""

    def __init__(
        self,
        session: Session,
        *,
        algorithm_version: str = "level_v1",
        max_radius_km: int = 30,
        search_days: int = 7,
        slot_minutes: int = 30,
        min_lead_minutes: int = 120,
        queue_ttl_hours: int = 24,
        default_timezone: str = "America/Sao_Paulo",
        trust_band_high_min: int = 80,
        trust_band_medium_min: int = 50,
        trust_band_expand_minutes: int = 3,
        trust_band_any_minutes: int = 8,
        randomizer: random.Random | None = None,
    ) -> None:
        self._session = session
        self._algorithm = algorithm_version
        self._max_radius = max_radius_km
        self._search_days = search_days
        self._slot_minutes = slot_minutes
        self._min_lead = min_lead_minutes
        self._ttl = timedelta(hours=queue_ttl_hours)
        self._timezone = default_timezone
        self._trust_high = trust_band_high_min
        self._trust_medium = trust_band_medium_min
        self._trust_expand = timedelta(minutes=trust_band_expand_minutes)
        self._trust_any = timedelta(minutes=trust_band_any_minutes)
        # Sorteio uniforme e não determinístico (ADR 0057). Testes podem injetar
        # outro ``random.Random`` sem alterar o comportamento de produção.
        self._random = randomizer or secrets.SystemRandom()
        self._busy: dict[uuid.UUID, list[tuple[datetime, datetime]]] = {}
        # Outbox de analytics: escreve na transação corrente, sem commit próprio.
        self._analytics = AnalyticsRecorder(session)

    # Fila ---------------------------------------------------------------

    def enqueue(
        self,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        *,
        court_preference: str | None = None,
        mode: str = "casual",
        now: datetime | None = None,
    ) -> QueueEntry:
        if mode not in ("casual", "ranked"):
            raise InvalidMode("modo de partida inválido")
        if court_preference is not None and court_preference not in COURT_PREFERENCES:
            raise InvalidCourtPreference("preferência de quadra inválida")

        sport_format = self._session.get(SportFormat, format_id)
        if sport_format is None or not sport_format.active:
            raise InvalidFormat("formato inexistente ou inativo")

        region = self._session.get(UserRegion, user_id)
        if region is None:
            raise RegionRequired("defina uma região antes de entrar na fila")

        current = ensure_utc(now or utcnow())
        if mode == "ranked" and TrustService(self._session).is_ranked_restricted(
            user_id, now=current
        ):
            raise RankedRestricted("restrição temporária para partidas ranqueadas")
        existing = self._session.scalar(
            select(QueueEntry).where(
                QueueEntry.user_id == user_id,
                QueueEntry.format_id == format_id,
                QueueEntry.mode == mode,
                QueueEntry.status == "waiting",
            )
        )
        if existing is not None:
            raise AlreadyQueued("já existe entrada ativa na fila")

        # Nível vem exclusivamente do perfil do formato (regra do dono,
        # 2026-11); a quadra da entrada pode vencer o perfil e também vira a
        # última preferência do perfil daquele formato (ADR 0064/0067).
        sport_profile = self._require_sport_profiles(
            user_id,
            [format_id],
            court_preferences=(
                {format_id: court_preference} if court_preference is not None else {}
            ),
        )[format_id]

        entry = self._build_entry(
            user_id,
            format_id,
            mode,
            sport_profile,
            region,
            court_preference=court_preference,
            now=current,
        )
        self._session.flush()
        return entry

    def latest_entry(self, user_id: uuid.UUID) -> QueueEntry | None:
        return self._session.scalar(
            select(QueueEntry)
            .where(
                QueueEntry.user_id == user_id,
                QueueEntry.status.in_(("waiting", "matched")),
            )
            .order_by(QueueEntry.created_at.desc())
            .limit(1)
        )

    def waiting_entries(self, user_id: uuid.UUID) -> list[QueueEntry]:
        """Todas as entradas aguardando do usuário, da mais recente para a mais antiga."""
        return list(
            self._session.scalars(
                select(QueueEntry)
                .where(
                    QueueEntry.user_id == user_id,
                    QueueEntry.status == "waiting",
                )
                .order_by(QueueEntry.created_at.desc(), QueueEntry.id)
            )
        )

    def matched_entries(self, user_id: uuid.UUID) -> list[QueueEntry]:
        """Entradas pareadas cujo lobby continua agendado.

        Só entram as ``matched`` ligadas a um lobby ``scheduled``: partidas
        ``cancelled``/``completed`` são histórico e não devem reaparecer como
        "partida encontrada" no app. Entrada ``matched`` sem ``lobby_id`` também
        é excluída — é um estado inconsistente, não uma partida encontrável.
        Ordem: ``matched_at`` decrescente, com ``created_at``/``id`` como
        desempate.

        Não há filtro por ``expires_at``: esse prazo governa apenas a
        permanência na fila ``waiting``; depois do pareamento, o ciclo de vida é
        do lobby e o horário combinado pode ser posterior ao TTL da entrada.
        """
        return list(
            self._session.scalars(
                select(QueueEntry)
                .outerjoin(Lobby, Lobby.id == QueueEntry.lobby_id)
                .outerjoin(ClosedLobby, ClosedLobby.id == QueueEntry.closed_lobby_id)
                .where(
                    QueueEntry.user_id == user_id,
                    QueueEntry.status == "matched",
                    or_(
                        and_(
                            QueueEntry.lobby_id.is_not(None),
                            Lobby.status == "scheduled",
                        ),
                        and_(
                            QueueEntry.closed_lobby_id.is_not(None),
                            ClosedLobby.status != "CANCELLED",
                        ),
                    ),
                )
                .order_by(
                    QueueEntry.matched_at.desc().nulls_last(),
                    QueueEntry.created_at.desc(),
                    QueueEntry.id,
                )
            )
        )

    def replace(
        self,
        user_id: uuid.UUID,
        format_ids: Sequence[uuid.UUID],
        modes: Sequence[str],
        *,
        court_preference: str | None = None,
        now: datetime | None = None,
    ) -> list[QueueEntry]:
        """Aplica a seleção cartesiana ``formatos × modos`` (compatibilidade).

        Contrato histórico do ``PUT``: cada formato é combinado com cada modo.
        Delega a :meth:`replace_targets`, que concentra validação e diff.
        """
        unique_formats = list(dict.fromkeys(format_ids))
        unique_modes = list(dict.fromkeys(modes))
        for mode in unique_modes:
            if mode not in ("casual", "ranked"):
                raise InvalidMode("modo de partida inválido")
        target = [(format_id, mode) for format_id in unique_formats for mode in unique_modes]
        return self.replace_targets(
            user_id,
            target,
            court_preference=court_preference,
            now=now,
        )

    def replace_targets(
        self,
        user_id: uuid.UUID,
        targets: Sequence[tuple[uuid.UUID, str]],
        *,
        court_preference: str | None = None,
        court_preferences: Mapping[tuple[uuid.UUID, str], str] | None = None,
        now: datetime | None = None,
    ) -> list[QueueEntry]:
        """Aplica uma lista explícita de pares ``(format_id, mode)``, atomicamente.

        Valida tudo antes de escrever. Depois compara os pares com as entradas
        ``waiting`` existentes:

        - par que permanece: a **mesma linha** é preservada (mesmo ``id``,
          ``created_at`` e ``matched_at``), atualizando nível e quadra;
        - par novo: é criado;
        - par que saiu: é cancelado.

        Nível sempre vem de ``UserSportProfile`` (a fila não aceita override de
        nível). A quadra pode vir do corpo: ``court_preferences`` mapeia
        ``(format_id, mode)`` para a preferência daquele par (ADR 0067) e vence
        o ``court_preference`` global; a preferência efetiva também vira a
        última preferência do perfil do formato. Se o mesmo formato aparece em
        mais de um par com valores diferentes, cada entrada guarda a sua e o
        perfil grava a última na ordem da seleção.

        Preservar ``created_at`` é o que sustenta o cronômetro de espera no app.
        Lista vazia apenas cancela a seleção. Par repetido é rejeitado: duas
        entradas para a mesma combinação seriam ambíguas. Formato sem perfil é
        recusado com ``ProfileSportRequired``.
        """
        target = list(dict.fromkeys(targets))
        if len(target) != len(targets):
            raise DuplicateSelection("par formato/modo repetido na seleção")
        for _, mode in target:
            if mode not in ("casual", "ranked"):
                raise InvalidMode("modo de partida inválido")

        wanted = set(target)
        item_preferences = dict(court_preferences or {})
        if court_preference is not None and court_preference not in COURT_PREFERENCES:
            raise InvalidCourtPreference("preferência de quadra inválida")
        for key, preference in item_preferences.items():
            if preference not in COURT_PREFERENCES:
                raise InvalidCourtPreference("preferência de quadra inválida")
            if key not in wanted:
                raise InvalidCourtPreference("preferência de quadra fora da seleção")

        current = ensure_utc(now or utcnow())
        unique_formats = list(dict.fromkeys(format_id for format_id, _ in target))
        region = self._session.get(UserRegion, user_id)
        if target:
            if region is None:
                raise RegionRequired("defina uma região antes de entrar na fila")
            for format_id in unique_formats:
                sport_format = self._session.get(SportFormat, format_id)
                if sport_format is None or not sport_format.active:
                    raise InvalidFormat("formato inexistente ou inativo")
            if any(mode == "ranked" for _, mode in target) and TrustService(
                self._session
            ).is_ranked_restricted(user_id, now=current):
                raise RankedRestricted("restrição temporária para partidas ranqueadas")

        if not target:
            self._cancel_waiting(user_id, current, reason="replaced")
            return []

        if region is None:
            # Inalcançável: a validação acima já exigiria a região. Mantido
            # explícito para o type checker, sem depender de ``assert``.
            raise RegionRequired("defina uma região antes de entrar na fila")

        # Preferência efetiva de cada par: item de ``selections[]`` vence o
        # global legado (ADR 0067). Um formato pode ter pares em modos
        # diferentes; cada entrada usa a sua, e o perfil grava a última na ordem.
        effective_preferences: dict[tuple[uuid.UUID, str], str | None] = {
            key: item_preferences.get(key, court_preference) for key in target
        }
        profile_preferences: dict[uuid.UUID, str] = {}
        for key, pair_preference in effective_preferences.items():
            if pair_preference is not None:
                profile_preferences[key[0]] = pair_preference

        profiles = self._require_sport_profiles(
            user_id,
            unique_formats,
            court_preferences=profile_preferences,
        )

        existing = list(
            self._session.scalars(
                select(QueueEntry)
                .where(
                    QueueEntry.user_id == user_id,
                    QueueEntry.status == "waiting",
                )
                .order_by(QueueEntry.created_at, QueueEntry.id)
            )
        )
        kept: dict[tuple[uuid.UUID, str], QueueEntry] = {}
        removed: list[QueueEntry] = []
        for entry in existing:
            key = (entry.format_id, entry.mode)
            if key in target and key not in kept:
                kept[key] = entry
            else:
                # Fora da nova seleção (ou duplicata histórica): cancelar.
                removed.append(entry)
        self._cancel_entries(removed, current, reason="replaced")

        # Ordem canônica dos eventos do PUT: canceladas → preservadas
        # (``queue_updated``) → novas (``queue_joined``). Por isso preservar
        # todos os pares antes de criar qualquer linha nova.
        by_key: dict[tuple[uuid.UUID, str], QueueEntry] = {}
        for format_id, mode in target:
            preserved = kept.get((format_id, mode))
            if preserved is None:
                continue
            self._refresh_entry(
                preserved,
                court_preference=effective_preferences[(format_id, mode)],
                profile=profiles[format_id],
                now=current,
            )
            by_key[(format_id, mode)] = preserved

        entries: list[QueueEntry] = []
        for format_id, mode in target:
            existing_entry = by_key.get((format_id, mode))
            if existing_entry is not None:
                entries.append(existing_entry)
                continue
            entries.append(
                self._build_entry(
                    user_id,
                    format_id,
                    mode,
                    profiles[format_id],
                    region,
                    court_preference=effective_preferences[(format_id, mode)],
                    now=current,
                )
            )
        self._session.flush()
        return entries

    def _require_sport_profiles(
        self,
        user_id: uuid.UUID,
        format_ids: Sequence[uuid.UUID],
        *,
        court_preferences: Mapping[uuid.UUID, str] | None = None,
    ) -> dict[uuid.UUID, UserSportProfile]:
        """Carrega o perfil esportivo de cada formato, exigindo que exista.

        O nível é sempre o do perfil. A quadra pode ser atualizada pela
        preferência efetiva da fila (``court_preferences``); formato sem
        preferência preserva a existente. Formato sem perfil é recusado antes
        de qualquer escrita para que a requisição seja atômica.
        """
        preferences = dict(court_preferences or {})
        profiles = {
            profile.format_id: profile
            for profile in self._session.scalars(
                select(UserSportProfile).where(
                    UserSportProfile.user_id == user_id,
                    UserSportProfile.format_id.in_(list(format_ids)),
                )
            )
        }
        for format_id in format_ids:
            if format_id not in profiles:
                raise ProfileSportRequired("cadastre nível e preferência de quadra para o formato")
            preference = preferences.get(format_id)
            if preference is not None:
                profiles[format_id].court_preference = preference
        return profiles

    def _refresh_entry(
        self,
        entry: QueueEntry,
        *,
        court_preference: str | None,
        profile: UserSportProfile,
        now: datetime,
    ) -> None:
        """Atualiza no lugar os campos derivados da requisição e do perfil.

        ``center_lat``, ``center_lng`` e ``radius_km`` não fazem parte do
        contrato do ``PUT`` (§23.1): continuam vindo da região gravada no
        servidor, nunca do corpo. ``level`` vem sempre do perfil; a quadra do
        par, quando informada, vence o perfil e é gravada. A linha preservada
        mantém ``created_at``, ``matched_at`` e ``expires_at`` originais.

        Só emite ``queue_updated`` quando algum valor realmente muda: repetir a
        mesma seleção não é novidade e não reinicia nada.
        """
        changed: dict[str, object] = {}
        if court_preference is not None and entry.court_preference != court_preference:
            changed["court_preference"] = court_preference
        if entry.level != profile.level:
            changed["level"] = profile.level
        if court_preference is not None:
            entry.court_preference = court_preference
        entry.level = profile.level
        if not changed:
            return
        self._analytics.record(
            event_name=QUEUE_UPDATED,
            event_id=self._analytics.updated_event_id(entry.id, changed),
            user_id=entry.user_id,
            occurred_at=now,
            properties={
                "entry_id": str(entry.id),
                "changed": sorted(changed),
            },
        )

    def _build_entry(
        self,
        user_id: uuid.UUID,
        format_id: uuid.UUID,
        mode: str,
        sport_profile: UserSportProfile,
        region: UserRegion,
        *,
        court_preference: str | None,
        now: datetime,
    ) -> QueueEntry:
        entry = QueueEntry(
            user_id=user_id,
            format_id=format_id,
            mode=mode,
            court_preference=court_preference or sport_profile.court_preference,
            level=sport_profile.level,
            status="waiting",
            center_lat=region.center_lat,
            center_lng=region.center_lng,
            radius_km=region.radius_km,
            created_at=now,
            updated_at=now,
            expires_at=now + self._ttl,
        )
        self._session.add(entry)
        # O id só existe depois do flush; o evento de domínio precisa dele.
        self._session.flush()
        self._analytics.record(
            event_name=QUEUE_JOINED,
            event_id=f"{entry.id}:joined",
            user_id=entry.user_id,
            occurred_at=now,
            properties={
                "entry_id": str(entry.id),
                "format_id": str(entry.format_id),
                "mode": entry.mode,
                "level": entry.level,
                "court_preference": entry.court_preference,
                "radius_km": entry.radius_km,
                # Bucket grosseiro (UF): coordenada precisa nunca sai daqui.
                "region_bucket": region.state or "unknown",
            },
        )
        return entry

    def leave(self, user_id: uuid.UUID) -> bool:
        """Cancela todas as entradas aguardando do usuário."""
        return self._cancel_waiting(user_id, ensure_utc(utcnow()), reason="user_leave") > 0

    def _cancel_entries(
        self,
        entries: Sequence[QueueEntry],
        now: datetime,
        *,
        reason: str,
    ) -> int:
        """Cancela apenas linhas ainda ``waiting`` no momento da escrita.

        O ``WHERE status = 'waiting'`` evita sobrescrever uma entrada que o
        worker pareou concorrentemente: entrada ``matched`` nunca é cancelada
        pela troca de seleção. ``close_reason``/``closed_at`` registram o
        motivo e o instante da transição; ``queue_cancelled`` sai uma vez por
        linha efetivamente fechada.
        """
        if not entries:
            return 0
        result = cast(
            "CursorResult[Any]",
            self._session.execute(
                update(QueueEntry)
                .where(
                    QueueEntry.id.in_([entry.id for entry in entries]),
                    QueueEntry.status == "waiting",
                )
                .values(
                    status="cancelled",
                    close_reason=reason,
                    closed_at=now,
                    updated_at=now,
                )
                .execution_options(synchronize_session="fetch")
            ),
        )
        # Cancela antes de inserir para não colidir com o índice único parcial.
        self._session.flush()
        for entry in entries:
            # ``fetch`` reflete no objeto só as linhas que o UPDATE alcançou.
            if entry.status != "cancelled":
                continue
            self._analytics.record(
                event_name=QUEUE_CANCELLED,
                event_id=f"{entry.id}:cancelled",
                user_id=entry.user_id,
                occurred_at=ensure_utc(entry.closed_at or now),
                properties={"entry_id": str(entry.id), "reason": reason},
            )
        return int(result.rowcount or 0)

    def _cancel_waiting(self, user_id: uuid.UUID, now: datetime, *, reason: str) -> int:
        entries = list(
            self._session.scalars(
                select(QueueEntry).where(
                    QueueEntry.user_id == user_id,
                    QueueEntry.status == "waiting",
                )
            )
        )
        return self._cancel_entries(entries, now, reason=reason)

    # Worker -------------------------------------------------------------

    def run_once(self, now: datetime | None = None) -> RunResult:
        current = ensure_utc(now or utcnow())
        run = MatchmakingRun(status="running", algorithm_version=self._algorithm)
        self._session.add(run)
        self._session.flush()

        try:
            expired = self._expire(current)
            with self._session.begin_nested():
                formed = self._form_all(current)
            run.entries_expired = expired
            run.lobbies_formed = formed
            run.status = "completed"
            run.finished_at = utcnow()
            self._session.flush()
            return RunResult(
                run_id=run.id,
                entries_expired=expired,
                lobbies_formed=formed,
            )
        except Exception:
            run.status = "failed"
            run.finished_at = utcnow()
            self._session.flush()
            raise

    def _expire(self, now: datetime) -> int:
        """Fecha entradas vencidas antes de qualquer formação de lobby.

        Expiração vem primeiro no ciclo: uma entrada vencida não pode virar
        ``matched`` no mesmo ``run_once``.
        """
        statement = (
            select(QueueEntry)
            .where(QueueEntry.status == "waiting", QueueEntry.expires_at <= now)
            .order_by(QueueEntry.created_at, QueueEntry.id)
        )
        if self._session.get_bind().dialect.name == "postgresql":
            statement = statement.with_for_update(skip_locked=True)
        expired_entries = list(self._session.scalars(statement))
        if not expired_entries:
            return 0
        result = cast(
            "CursorResult[Any]",
            self._session.execute(
                update(QueueEntry)
                .where(
                    QueueEntry.id.in_([entry.id for entry in expired_entries]),
                    QueueEntry.status == "waiting",
                )
                .values(
                    status="expired",
                    close_reason="expired",
                    closed_at=now,
                    updated_at=now,
                )
                .execution_options(synchronize_session="fetch")
            ),
        )
        self._session.flush()
        for entry in expired_entries:
            self._analytics.record(
                event_name=QUEUE_EXPIRED,
                event_id=f"{entry.id}:expired",
                user_id=entry.user_id,
                occurred_at=now,
                properties={
                    "entry_id": str(entry.id),
                    "waited_seconds": waited_seconds(entry.created_at, now),
                },
            )
        return int(result.rowcount or 0)

    def _form_all(self, now: datetime) -> int:
        groups: dict[tuple[uuid.UUID, str], list[QueueEntry]] = defaultdict(list)
        waiting = self._lock_waiting(now)
        self._busy = self._load_busy({entry.user_id for entry in waiting}, now)
        # Antes de formar um lobby novo, a fila casual tenta ocupar vagas de
        # lobbies fechados ``AUTO`` do mesmo formato. Ranqueada ignora os
        # fechados por definição.
        matched_users = self._fill_closed_lobbies(waiting, now)
        waiting = [entry for entry in waiting if entry.status == "waiting"]
        # O pool considera TODAS as entradas `waiting`, nunca apenas a mais
        # recente do usuário.
        for entry in waiting:
            groups[(entry.format_id, entry.mode)].append(entry)

        # Sorteio uniforme da ordem dos grupos: quando um usuário tem entradas
        # elegíveis em mais de um grupo, só uma vira lobby neste ciclo e a
        # escolhida não depende da ordem de criação (ADR 0057).
        group_keys = list(groups)
        self._random.shuffle(group_keys)

        formed = 0
        for format_id, mode in group_keys:
            sport_format = self._session.get(SportFormat, format_id)
            if sport_format is None or not sport_format.active:
                continue
            ratings = self._ratings_for_mode(format_id, mode)
            formed += self._form_group(
                sport_format,
                mode,
                groups[(format_id, mode)],
                now,
                ratings=ratings,
                exclude_users=matched_users,
            )
        return formed

    def _fill_closed_lobbies(
        self,
        waiting: Sequence[QueueEntry],
        now: datetime,
    ) -> set[uuid.UUID]:
        """Encaixa entradas casuais em lobbies fechados ``AUTO`` com vaga.

        A compatibilidade é do formato, do horário (disponibilidade do jogador
        e agenda) e do tipo de quadra; privada ainda exige o saldo mínimo de
        tickets, conferido sem consumir. ``APPROVAL`` nunca entra aqui: só é
        sugerido na API.
        """

        if not waiting:
            return set()
        lobbies = list(
            self._session.scalars(
                select(ClosedLobby)
                .where(
                    ClosedLobby.queue_join_mode == "AUTO",
                    ClosedLobby.status == "OPEN",
                    ClosedLobby.scheduled_start_at > now,
                )
                .order_by(ClosedLobby.scheduled_start_at.asc(), ClosedLobby.id.asc())
                .with_for_update(skip_locked=True)
            )
        )
        if not lobbies:
            return set()

        by_format: dict[uuid.UUID, list[QueueEntry]] = defaultdict(list)
        for entry in waiting:
            if entry.status == "waiting" and entry.mode == "casual":
                by_format[entry.format_id].append(entry)

        service = ClosedLobbyService(self._session)
        matched_users: set[uuid.UUID] = set()
        for lobby in lobbies:
            sport_format = self._session.get(SportFormat, lobby.format_id)
            if sport_format is None or not sport_format.active:
                continue
            for entry in by_format.get(lobby.format_id, ()):
                if entry.status != "waiting" or entry.user_id in matched_users:
                    continue
                if not self._entry_fits_closed_lobby(entry, lobby, now):
                    continue
                try:
                    service.join(lobby.id, entry.user_id, now=now)
                except ClosedLobbyError:
                    # Saldo insuficiente, vaga perdida na corrida ou lobby
                    # fechado: a entrada continua na fila para outro ciclo.
                    continue
                entry.status = "matched"
                entry.closed_lobby_id = lobby.id
                entry.matched_at = now
                entry.updated_at = now
                self._analytics.record(
                    event_name=QUEUE_MATCHED,
                    event_id=f"{entry.id}:matched",
                    user_id=entry.user_id,
                    occurred_at=now,
                    properties={
                        "entry_id": str(entry.id),
                        "lobby_id": None,
                        "closed_lobby_id": str(lobby.id),
                        "match_id": None,
                        "via": "closed_lobby",
                        "waited_seconds": waited_seconds(entry.created_at, now),
                    },
                )
                matched_users.add(entry.user_id)
                self._busy.setdefault(entry.user_id, []).append(
                    (
                        ensure_utc(lobby.scheduled_start_at),
                        ensure_utc(lobby.scheduled_end_at),
                    )
                )
            self._session.flush()
        return matched_users

    def _entry_fits_closed_lobby(
        self,
        entry: QueueEntry,
        lobby: ClosedLobby,
        now: datetime,
    ) -> bool:
        if lobby.format_id != entry.format_id:
            return False
        if lobby.court_type == "PUBLIC" and entry.court_preference == "PRIVATE_ONLY":
            return False
        if lobby.court_type == "PRIVATE" and entry.court_preference == "PUBLIC_ONLY":
            return False
        start = ensure_utc(lobby.scheduled_start_at)
        end = ensure_utc(lobby.scheduled_end_at)
        if start <= now or end <= start:
            return False
        if any(
            overlaps(start, end, busy_start, busy_end)
            for busy_start, busy_end in self._busy.get(entry.user_id, ())
        ):
            return False
        availability = self._availability(entry.user_id)
        return bool(availability) and windows_cover(availability, start, end)

    def _load_busy(
        self,
        user_ids: set[uuid.UUID],
        now: datetime,
    ) -> dict[uuid.UUID, list[tuple[datetime, datetime]]]:
        """Tempo já comprometido de cada participante.

        A autoridade é o **lobby**, não a reserva: ``bookings.lobby_id`` é único
        (1:1) e o horário é fixado em ``Lobby.scheduled_start_at``. O critério é
        temporal — qualquer lobby de matchmaking ou manual que ainda não
        terminou conta, exceto ``cancelled``. ``completed`` com horário futuro
        continua ocupando pelo intervalo; ``completed`` no passado já é
        descartado por ``scheduled_end_at > now``. Lobby fechado também ocupa
        o horário dos participantes, inclusive os encaixados pela fila.
        """
        busy: dict[uuid.UUID, list[tuple[datetime, datetime]]] = defaultdict(list)
        if not user_ids:
            return busy
        rows = self._session.execute(
            select(
                LobbyParticipant.user_id,
                Lobby.scheduled_start_at,
                Lobby.scheduled_end_at,
            )
            .join(Lobby, Lobby.id == LobbyParticipant.lobby_id)
            .where(
                LobbyParticipant.user_id.in_(user_ids),
                Lobby.origin.in_(("matchmaking", "manual")),
                Lobby.status != "cancelled",
                Lobby.scheduled_end_at > now,
            )
        )
        for user_id, start, end in rows:
            busy[user_id].append((ensure_utc(start), ensure_utc(end)))
        closed_rows = self._session.execute(
            select(
                ClosedLobbyParticipant.user_id,
                ClosedLobby.scheduled_start_at,
                ClosedLobby.scheduled_end_at,
            )
            .join(ClosedLobby, ClosedLobby.id == ClosedLobbyParticipant.lobby_id)
            .where(
                ClosedLobbyParticipant.user_id.in_(user_ids),
                ClosedLobby.status != "CANCELLED",
                ClosedLobby.scheduled_end_at > now,
            )
        )
        for user_id, start, end in closed_rows:
            busy[user_id].append((ensure_utc(start), ensure_utc(end)))
        return busy

    def _ratings_for_format(self, format_id: uuid.UUID) -> dict[uuid.UUID, float]:
        rows = self._session.execute(
            select(RatingAccount.user_id, RatingAccount.rating).where(
                RatingAccount.format_id == format_id
            )
        )
        return {user_id: rating for user_id, rating in rows}

    def _ratings_for_mode(self, format_id: uuid.UUID, mode: str) -> dict[uuid.UUID, float] | None:
        """Ratings do modo: MMR ranqueado ou Elo casual; nunca misturados."""
        if mode == "ranked":
            return self._ratings_for_format(format_id)
        if mode == "casual":
            return self._casual_ratings_for_format(format_id)
        return None

    def _casual_ratings_for_format(self, format_id: uuid.UUID) -> dict[uuid.UUID, float]:
        rows = self._session.execute(
            select(CasualRatingAccount.user_id, CasualRatingAccount.rating).where(
                CasualRatingAccount.format_id == format_id
            )
        )
        return {user_id: rating for user_id, rating in rows}

    @staticmethod
    def _casual_rating(entry: QueueEntry, ratings: dict[uuid.UUID, float]) -> float:
        """Rating casual do jogador; sem conta, cai no nível do perfil."""
        rating = ratings.get(entry.user_id)
        if rating is not None:
            return rating
        return casual_initial_rating(entry.level)

    def _trust_scores(self, user_ids: set[uuid.UUID]) -> dict[uuid.UUID, int]:
        """Score interno dos jogadores; conta ausente equivale a 100."""

        if not user_ids:
            return {}
        rows = self._session.execute(
            select(TrustAccount.user_id, TrustAccount.score).where(
                TrustAccount.user_id.in_(user_ids)
            )
        )
        return {user_id: int(score) for user_id, score in rows}

    def _trust_rank(self, user_id: uuid.UUID, scores: dict[uuid.UUID, int]) -> int:
        band = trust_band(
            scores.get(user_id, 100),
            high_min=self._trust_high,
            medium_min=self._trust_medium,
        )
        return {"high": 0, "medium": 1, "low": 2}[band]

    def _lock_waiting(self, now: datetime) -> list[QueueEntry]:
        statement = (
            select(QueueEntry)
            .where(QueueEntry.status == "waiting", QueueEntry.expires_at > now)
            .order_by(QueueEntry.created_at, QueueEntry.id)
        )
        if self._session.get_bind().dialect.name == "postgresql":
            statement = statement.with_for_update(skip_locked=True)
        return list(self._session.scalars(statement))

    def _form_group(
        self,
        sport_format: SportFormat,
        mode: str,
        entries: Sequence[QueueEntry],
        now: datetime,
        *,
        ratings: dict[uuid.UUID, float] | None = None,
        exclude_users: set[uuid.UUID] | None = None,
    ) -> int:
        needed = sport_format.total_participants
        if needed < 2:
            return 0

        pending = [
            entry
            for entry in entries
            if exclude_users is None or entry.user_id not in exclude_users
        ]
        trust_scores = (
            self._trust_scores({entry.user_id for entry in pending}) if mode == "casual" else {}
        )
        formed = 0
        while len(pending) >= needed:
            base = pending[0]
            selected = [base]
            formation: Formation | None = None
            candidates = pending[1:]
            if mode == "ranked" and ratings is not None:
                anchor_rating = ratings.get(base.user_id, 1500.0)
                candidates = sorted(
                    candidates,
                    key=lambda entry: (
                        abs(ratings.get(entry.user_id, 1500.0) - anchor_rating),
                        entry.created_at,
                        str(entry.id),
                    ),
                )
            elif mode == "casual" and ratings is not None:
                # Faixa larga que alarga com a espera da entrada mais antiga do
                # grupo; sem limite após 15 minutos (fila enche rápido).
                anchor_rating = self._casual_rating(base, ratings)
                span = casual_rating_span(now - ensure_utc(base.created_at))
                near = [
                    entry
                    for entry in candidates
                    if span is None
                    or abs(self._casual_rating(entry, ratings) - anchor_rating) <= span
                ]
                waited = now - ensure_utc(base.created_at)
                base_band = self._trust_rank(base.user_id, trust_scores)

                def casual_key(
                    entry: QueueEntry,
                    *,
                    base_band: int = base_band,
                    waited: timedelta = waited,
                    anchor_rating: float = anchor_rating,
                ) -> tuple[int, int, float, datetime, str]:
                    band = self._trust_rank(entry.user_id, trust_scores)
                    distance = abs(band - base_band)
                    # Preferência suave: a banda própria vem primeiro; a
                    # adjacente entra após N minutos e qualquer banda após M.
                    # Nada é excluído — o fallback é a própria lista completa.
                    if waited < self._trust_expand:
                        tier = 0 if distance == 0 else 1
                        # Antes de N só a própria faixa é preferida; as demais
                        # continuam no fallback por rating, sem bloquear.
                        band_order = distance if tier == 0 else 0
                    elif waited < self._trust_any:
                        tier = 0 if distance <= 1 else 1
                        band_order = distance
                    else:
                        tier = 0
                        band_order = distance
                    return (
                        tier,
                        band_order,
                        abs(self._casual_rating(entry, ratings) - anchor_rating),
                        entry.created_at,
                        str(entry.id),
                    )

                candidates = sorted(near, key=casual_key)
            for candidate in candidates:
                if len(selected) == needed:
                    break
                trial = [*selected, candidate]
                trial_formation = self._evaluate(trial, sport_format, now)
                if trial_formation is not None:
                    selected.append(candidate)
                    formation = trial_formation
            if len(selected) != needed or formation is None:
                # A entrada mais antiga não fecha grupo; tenta a próxima sem bloqueá-la.
                pending = pending[1:]
                continue

            teams = None
            if mode == "ranked" and ratings is not None:
                try:
                    teams = balance_teams_by_rating(
                        [(entry.user_id, ratings.get(entry.user_id, 1500.0)) for entry in selected],
                        team_size=needed // 2,
                        max_span=MAX_RANKED_TEAM_SPAN,
                    )
                except RatingBalanceError:
                    pending = pending[1:]
                    continue

            self._create_lobby(
                sport_format,
                mode,
                selected,
                formation,
                now,
                ratings=ratings,
                teams=teams,
            )
            if exclude_users is not None:
                exclude_users.update(entry.user_id for entry in selected)
            formed += 1
            pending = [entry for entry in pending if entry not in selected]
        return formed

    def _evaluate(
        self,
        entries: Sequence[QueueEntry],
        sport_format: SportFormat,
        now: datetime,
    ) -> Formation | None:
        court = court_intersection(entry.court_preference for entry in entries)
        if court is None:
            return None

        region = meeting_region(
            [
                RegionPoint(
                    lat=entry.center_lat,
                    lng=entry.center_lng,
                    radius_km=entry.radius_km,
                )
                for entry in entries
            ],
            self._max_radius,
        )
        if region is None:
            return None

        availability = [self._availability(entry.user_id) for entry in entries]
        blocked = [interval for entry in entries for interval in self._busy.get(entry.user_id, ())]
        start = select_start(
            availability,
            duration_minutes=sport_format.duration_minutes,
            now=now,
            search_days=self._search_days,
            slot_minutes=self._slot_minutes,
            min_lead_minutes=self._min_lead,
            default_timezone=self._timezone,
            blocked=blocked,
        )
        if start is None:
            return None
        return Formation(court=court, region=region, start=start)

    def _availability(self, user_id: uuid.UUID) -> list[AvailabilityWindow]:
        rows = self._session.scalars(select(Availability).where(Availability.user_id == user_id))
        return [
            AvailabilityWindow(
                weekday=row.weekday,
                start_time=row.start_time,
                end_time=row.end_time,
                timezone=row.timezone,
            )
            for row in rows
        ]

    def _create_lobby(
        self,
        sport_format: SportFormat,
        mode: str,
        entries: Sequence[QueueEntry],
        formation: Formation,
        now: datetime,
        *,
        ratings: dict[uuid.UUID, float] | None = None,
        teams: dict[uuid.UUID, int] | None = None,
    ) -> Lobby:
        algorithm_version = MMR_ALGORITHM_VERSION if mode == "ranked" else self._algorithm
        lobby = Lobby(
            format_id=sport_format.id,
            format_version=sport_format.version,
            origin="matchmaking",
            mode=mode,
            status="scheduled",
            court_preference=formation.court,
            scheduled_start_at=formation.start,
            scheduled_end_at=formation.start + timedelta(minutes=sport_format.duration_minutes),
            duration_minutes=sport_format.duration_minutes,
            center_lat=formation.region.lat,
            center_lng=formation.region.lng,
            radius_km=formation.region.radius_km,
            algorithm_version=algorithm_version,
        )
        self._session.add(lobby)
        self._session.flush()

        if teams is None:
            if mode == "ranked":
                teams = balance_teams_by_rating(
                    [
                        (
                            entry.user_id,
                            (ratings or {}).get(entry.user_id, 1500.0),
                        )
                        for entry in entries
                    ],
                    team_size=sport_format.total_participants // 2,
                    max_span=MAX_RANKED_TEAM_SPAN,
                )
            else:
                teams = balance_teams(
                    [
                        Candidate(
                            user_id=entry.user_id,
                            level=entry.level,
                            region=RegionPoint(entry.center_lat, entry.center_lng, entry.radius_km),
                        )
                        for entry in entries
                    ]
                )
        participants: list[LobbyParticipant] = []
        for entry in entries:
            participant = LobbyParticipant(
                lobby_id=lobby.id,
                user_id=entry.user_id,
                queue_entry_id=entry.id,
                team=teams[entry.user_id],
                level=entry.level,
            )
            participants.append(participant)
            self._session.add(participant)
            entry.status = "matched"
            entry.lobby_id = lobby.id
            entry.matched_at = now
            entry.updated_at = now
        # O tempo passa a estar comprometido para todos os participantes, mesmo
        # que outras entradas do mesmo usuário continuem `waiting`.
        lobby_end = formation.start + timedelta(minutes=sport_format.duration_minutes)
        for entry in entries:
            self._busy.setdefault(entry.user_id, []).append((formation.start, lobby_end))
        self._session.flush()
        match = create_match_for_lobby(self._session, lobby, participants, now=now)
        # Ordem canônica do ciclo: entrada pareada → lobby → partida. Os ids
        # sequenciais da Outbox preservam essa ordem dentro de ``occurred_at``.
        for entry in entries:
            self._analytics.record(
                event_name=QUEUE_MATCHED,
                event_id=f"{entry.id}:matched",
                user_id=entry.user_id,
                occurred_at=now,
                properties={
                    "entry_id": str(entry.id),
                    "lobby_id": str(lobby.id),
                    "closed_lobby_id": None,
                    "match_id": str(match.id),
                    "via": "new_lobby",
                    "waited_seconds": waited_seconds(entry.created_at, now),
                },
            )
        self._analytics.record(
            event_name=LOBBY_CREATED,
            event_id=f"{lobby.id}:created",
            occurred_at=now,
            properties={
                "lobby_id": str(lobby.id),
                "format_id": str(lobby.format_id),
                "mode": lobby.mode,
                "size": len(entries),
                "origin": "matchmaking",
            },
        )
        self._analytics.record(
            event_name=MATCH_CREATED,
            event_id=f"{match.id}:created",
            occurred_at=now,
            properties={
                "match_id": str(match.id),
                "lobby_id": str(lobby.id),
                "format_id": str(lobby.format_id),
                "mode": lobby.mode,
                "participants": len(entries),
            },
        )
        return lobby
