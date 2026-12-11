"""Reconciliação de partidas ``FINALIZED`` sem evento de OP (ADR 0092 §2.10).

A finalização ranqueada aplica o OP na mesma transação do resultado; ainda
assim, uma falha ignorada, um deploy anterior ao hook ou a janela entre a
finalização e o fechamento da temporada podem deixar uma partida ``FINALIZED``
sem evento para um participante presente (``checked_in``) ou ausente
(``no_show``). Este serviço encontra essas partidas e reaplica ``apply_match``
de forma idempotente.

Regras operacionais:

- a partida nunca é reprocessada quando o participante já tem evento de
  resultado (``placement``, ``ranked_match`` ou ``no_show``);
- ``now=match.finalized_at`` resolve a temporada vigente na época, evitando
  lançar uma partida antiga na temporada atual;
- ``dry_run`` é o padrão e não persiste nada: cada candidato é aplicado dentro
  de um savepoint que é sempre desfeito, só para medir o que aconteceria;
- na execução real o commit é por lote; um erro inesperado desfaz o lote
  inteiro, sem escrita parcial;
- ``OpNotApplicable`` (sem temporada, sem presença, sem MMR) é contabilizado
  como ``skipped`` e não interrompe o lote.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc
from app.modules.matches.models import Match, MatchParticipant
from app.modules.matchmaking.models import Lobby
from app.modules.op.models import OpEvent
from app.modules.op.service import RESULT_EVENT_TYPES, OpNotApplicable, OpService

logger = logging.getLogger("joga.op.reconcile")

# Estados de participante que geram evento de resultado: presença confirmada e
# ausência. ``confirmed``/``declined``/``invited`` nunca recebem OP.
OP_PARTICIPANT_STATUSES = ("checked_in", "no_show")
FINAL_RESULTS = ("TEAM_1", "TEAM_2", "DRAW")

DEFAULT_LIMIT = 100
DEFAULT_BATCH_SIZE = 50


@dataclass(frozen=True)
class ReconciliationResult:
    """Contadores de uma execução; ``applied``/``already``/... são partidas."""

    candidates: int
    applied: int
    already: int
    skipped: int
    errors: int
    events: int
    dry_run: bool


@dataclass
class _Counters:
    applied: int = 0
    already: int = 0
    skipped: int = 0
    errors: int = 0
    events: int = 0

    def merge(self, other: _Counters) -> None:
        self.applied += other.applied
        self.already += other.already
        self.skipped += other.skipped
        self.errors += other.errors
        self.events += other.events


def missing_op_candidates(
    session: Session,
    *,
    limit: int = DEFAULT_LIMIT,
    since: datetime | None = None,
) -> list[tuple[uuid.UUID, datetime | None]]:
    """Partidas ranqueadas finalizadas com participante sem evento de resultado.

    Retorna ``(match_id, finalized_at)`` em ordem cronológica. A ausência de
    evento é avaliada apenas para participantes ``checked_in``/``no_show``;
    quem já tem ``placement``/``ranked_match``/``no_show`` não entra.
    """
    if limit <= 0:
        raise ValueError("limit deve ser positivo")

    missing_event = (
        select(MatchParticipant.id)
        .where(
            MatchParticipant.match_id == Match.id,
            MatchParticipant.status.in_(OP_PARTICIPANT_STATUSES),
            ~exists().where(
                OpEvent.match_id == Match.id,
                OpEvent.user_id == MatchParticipant.user_id,
                OpEvent.event_type.in_(RESULT_EVENT_TYPES),
            ),
        )
        .exists()
    )
    statement = (
        select(Match.id, Match.finalized_at)
        .join(Lobby, Lobby.id == Match.lobby_id)
        .where(
            Match.state == "FINALIZED",
            Match.final_result.in_(FINAL_RESULTS),
            Lobby.mode == "ranked",
            missing_event,
        )
        .order_by(Match.finalized_at.asc().nulls_last(), Match.id)
        .limit(limit)
    )
    if since is not None:
        statement = statement.where(Match.finalized_at >= ensure_utc(since))
    rows = session.execute(statement).all()
    return [(row[0], row[1]) for row in rows]


def reconcile_missing_op(
    session: Session,
    *,
    dry_run: bool = True,
    limit: int = DEFAULT_LIMIT,
    since: datetime | None = None,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> ReconciliationResult:
    """Aplica o OP das partidas que ficaram sem evento.

    ``dry_run=True`` (padrão) simula cada candidato em um savepoint desfeito e
    não persiste nada. ``dry_run=False`` faz commit por lote; um erro
    inesperado desfaz o lote inteiro e é contabilizado em ``errors``.
    """
    if limit <= 0:
        raise ValueError("limit deve ser positivo")
    if batch_size <= 0:
        raise ValueError("batch_size deve ser positivo")

    candidates = missing_op_candidates(session, limit=limit, since=since)
    totals = _Counters()
    for offset in range(0, len(candidates), batch_size):
        batch = candidates[offset : offset + batch_size]
        if dry_run:
            totals.merge(_preview_batch(session, batch))
        else:
            totals.merge(_apply_batch(session, batch))

    result = ReconciliationResult(
        candidates=len(candidates),
        applied=totals.applied,
        already=totals.already,
        skipped=totals.skipped,
        errors=totals.errors,
        events=totals.events,
        dry_run=dry_run,
    )
    logger.info(
        "op.reconcile: dry_run=%s candidatos=%s aplicadas=%s ja_aplicadas=%s "
        "ignoradas=%s erros=%s eventos=%s",
        result.dry_run,
        result.candidates,
        result.applied,
        result.already,
        result.skipped,
        result.errors,
        result.events,
    )
    return result


def _preview_batch(
    session: Session,
    batch: Sequence[tuple[uuid.UUID, datetime | None]],
) -> _Counters:
    """Simula o lote sem persistir; cada candidato tem seu próprio savepoint."""
    counters = _Counters()
    for match_id, finalized_at in batch:
        savepoint = session.begin_nested()
        try:
            result = _apply_one(session, match_id, finalized_at)
        except OpNotApplicable:
            counters.skipped += 1
        except Exception:
            counters.errors += 1
            logger.warning("op.reconcile: prévia falhou em match=%s", match_id, exc_info=True)
        else:
            counters.merge(result)
        finally:
            savepoint.rollback()
    return counters


def _apply_batch(
    session: Session,
    batch: Sequence[tuple[uuid.UUID, datetime | None]],
) -> _Counters:
    """Aplica o lote em uma transação; qualquer erro desfaz o lote inteiro."""
    counters = _Counters()
    try:
        for match_id, finalized_at in batch:
            try:
                result = _apply_one(session, match_id, finalized_at)
            except OpNotApplicable:
                counters.skipped += 1
                continue
            counters.merge(result)
        session.commit()
    except Exception:
        session.rollback()
        counters = _Counters(errors=len(batch))
        logger.exception(
            "op.reconcile: lote abortado (%s partidas); nenhuma escrita persistida",
            len(batch),
        )
    logger.info(
        "op.reconcile: lote=%s aplicadas=%s ja_aplicadas=%s ignoradas=%s erros=%s",
        len(batch),
        counters.applied,
        counters.already,
        counters.skipped,
        counters.errors,
    )
    return counters


def _apply_one(
    session: Session,
    match_id: uuid.UUID,
    finalized_at: datetime | None,
) -> _Counters:
    """Aplica o OP de uma partida usando a temporada de ``finalized_at``."""
    counters = _Counters()
    if finalized_at is None:
        logger.warning("op.reconcile: match=%s finalizada sem finalized_at", match_id)
        counters.skipped += 1
        return counters

    result = OpService(session).apply_match(match_id, now=ensure_utc(finalized_at))
    if result.applied:
        counters.applied += 1
        counters.events += result.applied
    elif result.already_applied:
        counters.already += 1
    else:
        counters.skipped += 1
    return counters


__all__ = [
    "DEFAULT_BATCH_SIZE",
    "DEFAULT_LIMIT",
    "ReconciliationResult",
    "missing_op_candidates",
    "reconcile_missing_op",
]
