"""Expira convites de indicação vencidos e reconcilia créditos pendentes.

Uso:
    python -m scripts.expire_referrals
    python -m scripts.expire_referrals --loop --interval 3600

A rotina é idempotente: convites ``PENDING`` com partida realizada dentro da
janela são qualificados antes de expirar; convites ``QUALIFIED`` sem temporada
recebem as chaves quando uma temporada ativa existe. Nada é creditado para
convite vencido ou rejeitado.
"""

from __future__ import annotations

import argparse
import logging
import time

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.infrastructure.database.engine import build_engine
from app.modules.referrals.service import expire_pending, grant_qualified_without_keys

logger = logging.getLogger("joga.referrals")


def run_once(session: Session) -> int:
    try:
        expired = expire_pending(session)
        granted = grant_qualified_without_keys(session)
        session.commit()
    except Exception:
        session.rollback()
        logger.exception("expiração de indicações falhou")
        return 1
    logger.info("indicações: expirados=%s creditos_reconciliados=%s", expired, granted)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--loop", action="store_true")
    parser.add_argument("--interval", type=int, default=3600)
    args = parser.parse_args()

    logging.basicConfig(level=get_settings().log_level)
    engine = build_engine(get_settings())
    exit_code = 0
    with Session(engine) as session:
        if not args.loop:
            exit_code = run_once(session)
        else:
            try:
                while True:
                    run_once(session)
                    time.sleep(max(1, args.interval))
            except KeyboardInterrupt:
                logger.info("rotina de indicações encerrada")
    engine.dispose()
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
