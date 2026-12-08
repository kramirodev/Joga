"""Drenagem da Outbox de analytics no processo da API.

O Render free não mantém worker dedicado. Com
``JOGA_ANALYTICS_INLINE_DRAIN_ENABLED=true`` a API drena a Outbox enquanto
estiver acordada, usando o mesmo advisory lock do worker agendado para não
duplicar envio. Sem ``JOGA_POSTHOG_PROJECT_API_KEY`` os ciclos ficam em no-op e
nenhum evento é marcado como processado: a Outbox continua sendo a fonte da
verdade.

Nenhum log deste módulo inclui evento, ``distinct_id`` ou ``properties``.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import datetime
from typing import Self

from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.infrastructure.database.dependency import get_engine, get_session_factory
from app.modules.analytics.dispatcher import DrainReport, drain_analytics_outbox
from app.modules.analytics.drain_lock import analytics_drain_lock
from app.modules.analytics.posthog import AnalyticsBatchSender, build_posthog_sender
from app.modules.identity.clock import utcnow

logger = logging.getLogger("joga.analytics")

TASK_NAME = "joga-analytics-inline-drain"
MIN_INTERVAL_SECONDS = 10
MAX_INTERVAL_SECONDS = 300


class InlineAnalyticsDrain:
    """Task asyncio que drena a Outbox de analytics em intervalos regulares."""

    def __init__(
        self,
        settings: Settings,
        *,
        session_factory: sessionmaker[Session],
        engine: Engine,
        sender_factory: Callable[[Settings], AnalyticsBatchSender | None] = build_posthog_sender,
        lock: Callable[[Engine | Connection], AbstractContextManager[bool]] = analytics_drain_lock,
        now: Callable[[], datetime] = utcnow,
        interval_seconds: int | None = None,
    ) -> None:
        interval = (
            settings.analytics_inline_drain_interval_seconds
            if interval_seconds is None
            else interval_seconds
        )
        if not MIN_INTERVAL_SECONDS <= interval <= MAX_INTERVAL_SECONDS:
            raise ValueError(
                "intervalo da drenagem inline de analytics deve ficar entre "
                f"{MIN_INTERVAL_SECONDS} e {MAX_INTERVAL_SECONDS} segundos"
            )
        self._settings = settings
        self._session_factory = session_factory
        self._engine = engine
        self._sender_factory = sender_factory
        self._lock = lock
        self._now = now
        self._interval = interval
        self._task: asyncio.Task[None] | None = None
        self._sender_unavailable = False

    @classmethod
    def from_settings(cls, settings: Settings) -> Self:
        return cls(
            settings,
            session_factory=get_session_factory(),
            engine=get_engine(),
        )

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    def run_cycle(self) -> DrainReport | None:
        """Executa um ciclo bloqueante; chamar fora do event loop."""
        if self._sender_unavailable:
            return None
        sender = self._sender_factory(self._settings)
        if sender is None:
            self._sender_unavailable = True
            logger.warning(
                "analytics: drenagem inline sem PostHog configurado; ciclos "
                "desativados e nenhum evento marcado como processado"
            )
            return None
        try:
            with self._lock(self._engine) as acquired:
                if not acquired:
                    logger.info("analytics: ciclo inline ignorado; outro drenador ativo")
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
                                retry_base_seconds=(
                                    self._settings.analytics_outbox_retry_base_seconds
                                ),
                                now=self._now(),
                            )
                            session.commit()
                        except Exception:
                            session.rollback()
                            logger.exception(
                                "analytics: ciclo inline falhou; Outbox preservada para o "
                                "próximo ciclo"
                            )
                            return None
                finally:
                    elapsed_ms = (time.perf_counter() - started) * 1000
                    logger.debug("analytics: ciclo inline em %.0f ms", elapsed_ms)
        finally:
            sender.close()
        logger.info(
            "analytics: ciclo inline selecionados=%s enviados=%s falhas=%s",
            report.selected,
            report.sent,
            report.failed,
        )
        return report

    async def start(self) -> None:
        if self.running:
            return
        self._task = asyncio.create_task(self._run(), name=TASK_NAME)

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task is None:
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
        logger.info("analytics: drenagem inline encerrada")

    async def _run(self) -> None:
        while True:
            try:
                await asyncio.to_thread(self.run_cycle)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception(
                    "analytics: ciclo inline falhou; nova tentativa no próximo intervalo"
                )
            await asyncio.sleep(self._interval)


__all__ = ["InlineAnalyticsDrain"]
