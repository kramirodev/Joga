"""Ponto de entrada da API JOGA."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.v1.router import api_router
from app.core.config import Settings, get_settings
from app.core.environments import is_local
from app.core.logging import configure_logging
from app.core.observability import install_observability
from app.core.text import TextPolicyError
from app.infrastructure.database.dependency import get_session_factory
from app.modules.analytics.inline_drain import InlineAnalyticsDrain
from app.modules.email.inline_drain import InlineEmailDrain
from app.modules.observability.service import LogDispatcher


def _validation_fields(exc: RequestValidationError) -> list[dict[str, str]]:
    fields: list[dict[str, str]] = []
    for error in exc.errors():
        location = ".".join(str(part) for part in error.get("loc", ()))
        fields.append(
            {
                "field": location or "body",
                "code": str(error.get("type", "invalid")),
                "message": str(error.get("msg", "Valor inválido")),
            }
        )
    return fields


def _validation_policy_error(exc: RequestValidationError) -> TextPolicyError | None:
    """Primeiro erro de política de texto, se houver, com código específico."""

    for error in exc.errors():
        original = (error.get("ctx") or {}).get("error")
        if isinstance(original, TextPolicyError):
            return original
    return None


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved = settings or get_settings()
    configure_logging(resolved.log_level)
    inline_drain = (
        InlineEmailDrain.from_settings(resolved) if resolved.email_inline_drain_enabled else None
    )
    analytics_inline_drain = (
        InlineAnalyticsDrain.from_settings(resolved)
        if resolved.analytics_inline_drain_enabled
        else None
    )
    dispatcher = (
        LogDispatcher(resolved, session_factory=get_session_factory())
        if resolved.observability_enabled
        else None
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.email_inline_drain = inline_drain
        app.state.analytics_inline_drain = analytics_inline_drain
        app.state.observability = dispatcher
        if inline_drain is not None:
            await inline_drain.start()
        if analytics_inline_drain is not None:
            await analytics_inline_drain.start()
        if dispatcher is not None:
            await dispatcher.start()
        try:
            yield
        finally:
            if inline_drain is not None:
                await inline_drain.stop()
            if analytics_inline_drain is not None:
                await analytics_inline_drain.stop()
            if dispatcher is not None:
                await dispatcher.stop()

    # Docs e schema só existem em ambiente local/teste. Fora deles a superfície
    # pública não expõe inventário de rotas nem console interativo.
    docs_enabled = is_local(resolved.environment)

    app = FastAPI(
        title="JOGA API",
        version="0.1.0",
        docs_url="/api/docs" if docs_enabled else None,
        openapi_url="/api/openapi.json" if docs_enabled else None,
        redoc_url="/redoc" if docs_enabled else None,
        lifespan=lifespan,
    )

    @app.exception_handler(RequestValidationError)
    async def _handle_validation_error(
        _request: Request,
        exc: RequestValidationError,
    ) -> JSONResponse:
        policy_error = _validation_policy_error(exc)
        code = policy_error.code if policy_error is not None else "validation_error"
        message = policy_error.message if policy_error is not None else "Dados inválidos"
        return JSONResponse(
            status_code=422,
            content={
                "detail": {
                    "code": code,
                    "message": message,
                    "fields": _validation_fields(exc),
                }
            },
        )

    app.include_router(api_router, prefix="/api/v1")
    app.state.settings = resolved
    # Precisa ser registrado antes da observabilidade para que a rejeição por
    # Host também receba request ID, headers padrão e log. ``www_redirect`` fica
    # desligado: um Host não permitido nunca vira redirect.
    app.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=resolved.trusted_host_list,
        www_redirect=False,
    )
    install_observability(app, resolved)
    return app


app = create_app()
