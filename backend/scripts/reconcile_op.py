"""Reconcilia partidas ranqueadas finalizadas que ficaram sem evento de OP.

Uso:
    python -m scripts.reconcile_op                     # dry-run (padrão)
    python -m scripts.reconcile_op --apply             # grava, em lotes
    python -m scripts.reconcile_op --apply --limit 500 --since 2026-10-01
    python -m scripts.reconcile_op --apply --batch-size 25

Sem ``--apply`` nada é escrito: cada candidato é simulado e desfeito. Com
``--apply`` o commit é por lote e um erro inesperado desfaz o lote inteiro.
O log não imprime dados pessoais; só contadores e o UUID da partida.

Rode depois de ``scripts.apply_ratings``: sem ``rating_event`` a partida não
tem MMR e aparece como ``ignoradas`` em vez de gerar OP.
"""

from __future__ import annotations

import argparse
import logging
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.infrastructure.database.engine import build_engine
from app.modules.identity.clock import ensure_utc
from app.modules.op.reconciliation import (
    DEFAULT_BATCH_SIZE,
    DEFAULT_LIMIT,
    ReconciliationResult,
    reconcile_missing_op,
)

logger = logging.getLogger("joga.op.reconcile")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply",
        action="store_true",
        help="executa de verdade; sem esta flag o padrão é dry-run",
    )
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT)
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument(
        "--since",
        default=None,
        help="só partidas finalizadas a partir desta data ISO 8601 (ex.: 2026-10-01)",
    )
    return parser


def parse_since(value: str | None) -> datetime | None:
    if value is None:
        return None
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return ensure_utc(parsed)


def format_result(result: ReconciliationResult) -> str:
    mode = "dry-run" if result.dry_run else "aplicado"
    return (
        f"modo={mode} candidatos={result.candidates} "
        f"aplicadas={result.applied} ja_aplicadas={result.already} "
        f"ignoradas={result.skipped} erros={result.errors} eventos={result.events}"
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.limit <= 0:
        parser.error("--limit deve ser positivo")
    if args.batch_size <= 0:
        parser.error("--batch-size deve ser positivo")
    try:
        since = parse_since(args.since)
    except ValueError as exc:
        parser.error(f"--since inválido: {exc}")

    logging.basicConfig(level=get_settings().log_level)
    engine = build_engine(get_settings())
    try:
        with Session(engine) as session:
            result = reconcile_missing_op(
                session,
                dry_run=not args.apply,
                limit=args.limit,
                since=since,
                batch_size=args.batch_size,
            )
    finally:
        engine.dispose()

    print(format_result(result))
    return 1 if result.errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
