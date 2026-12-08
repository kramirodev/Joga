"""Worker de analytics: Outbox -> PostHog.

Rodar como processo separado:

    python -m workers.analytics_outbox

O intervalo, o lote e o backoff vêm de ``JOGA_ANALYTICS_OUTBOX_*``. Sem
``JOGA_POSTHOG_PROJECT_API_KEY`` o worker não envia e **não** marca eventos como
processados: a Outbox continua sendo a fonte da verdade até alguém configurar a
chave. Nenhum evento é montado no app nem em callback de requisição.
"""

from __future__ import annotations

import logging
import signal
import threading
import time
from collections.abc import Callable
from datetime import datetime
from types import FrameType

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.infrastructure.database.dependency import get_engine, get_session_factory
from app.modules.analytics.dispatcher import DrainReport, drain_analytics_outbox
from app.modules.analytics.posthog import AnalyticsBatchSender, build_posthog_sender
from app.modules.identity.clock import utcnow

logger = logging.getLogger("joga.analytics")

SenderFactory = Callable[[Settings], AnalyticsBatchSender | None]


class AnalyticsOutboxWorker:
    """Loop de drenagem; cada ciclo abre e fecha uma sessão curta."""

    def __init__(
        self,
        settings: Settings,
        *,
        session_factory: sessionmaker[Session],
        sender_factory: SenderFactory = build_posthog_sender,
        stop_event: threading.Event | None = None,
        interval_seconds: int | None = None,
        now: Callable[[], datetime] = utcnow,
    ) -> None:
        interval = (
            settings.analytics_outbox_interval_seconds
            if interval_seconds is None
            else interval_seconds
        )
        if interval < 1:
            raise ValueError("intervalo do worker de analytics deve ser de ao menos 1 segundo")
        self._settings = settings
        self._session_factory = session_factory
        self._sender_factory = sender_factory
        self._stop = stop_event or threading.Event()
        self._interval = interval
        self._now = now
        self._sender_unavailable = False

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        stop_event: threading.Event | None = None,
    ) -> AnalyticsOutboxWorker:
        return cls(
            settings,
            session_factory=get_session_factory(),
            stop_event=stop_event,
        )

    def run_cycle(self) -> DrainReport | None:
        """Executa um ciclo bloqueante; chamar fora do event loop."""
        if self._sender_unavailable:
            return None
        sender = self._sender_factory(self._settings)
        if sender is None:
            self._sender_unavailable = True
            logger.warning(
                "analytics: PostHog sem chave configurada; "
                "nenhum evento será enviado nem marcado como processado"
            )
            return None
        started = time.perf_counter()
        try:
            with self._session_factory() as session:
                try:
                    report = drain_analytics_outbox(
                        session,
                        sender,
                        batch_size=self._settings.analytics_outbox_batch_size,
                        max_attempts=self._settings.analytics_outbox_max_attempts,
                        retry_base_seconds=self._settings.analytics_outbox_retry_base_seconds,
                        now=self._now(),
                    )
                    session.commit()
                except Exception:
                    session.rollback()
                    logger.exception("analytics: ciclo falhou; Outbox preservada")
                    return None
        finally:
            sender.close()
        logger.info(
            "analytics: selecionados=%s enviados=%s falhas=%s tempo_ms=%s",
            report.selected,
            report.sent,
            report.failed,
            int((time.perf_counter() - started) * 1000),
        )
        return report

    def run(self, *, max_cycles: int | None = None) -> None:
        """Loop com parada graciosa; ``max_cycles`` existe para testes."""
        if max_cycles is not None and max_cycles < 1:
            raise ValueError("max_cycles deve ser positivo")
        cycles = 0
        while not self._stop.is_set():
            try:
                self.run_cycle()
            except Exception:
                logger.exception("analytics: ciclo inesperado falhou; nova tentativa no próximo")
            cycles += 1
            if max_cycles is not None and cycles >= max_cycles:
                break
            if self._stop.wait(self._interval):
                break
        logger.info("analytics: worker encerrado")


def _install_stop_handlers(stop: threading.Event) -> None:
    def _handle(signum: int, _frame: FrameType | None) -> None:
        logger.info("analytics: sinal %s recebido; encerrando após o ciclo atual", signum)
        stop.set()

    signal.signal(signal.SIGINT, _handle)
    signal.signal(signal.SIGTERM, _handle)


def main() -> int:
    settings = get_settings()
    logging.basicConfig(
        level=settings.log_level.upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    stop = threading.Event()
    _install_stop_handlers(stop)
    try:
        AnalyticsOutboxWorker.from_settings(settings, stop_event=stop).run()
    finally:
        get_engine().dispose()
    return 0


__all__ = ["AnalyticsOutboxWorker", "main"]


if __name__ == "__main__":
    raise SystemExit(main())
