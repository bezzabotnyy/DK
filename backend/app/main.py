import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import admin, arm, auth, executor, files, notifications, public, reports, requests
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.logging import setup_logging
from app.db.session import get_session
from app.schemas.common import ErrorOut

log = logging.getLogger("app")

_HTTP_CODES = {
    400: ("bad_request", "Некорректный запрос"),
    401: ("unauthorized", "Требуется вход в систему"),
    403: ("forbidden", "Недостаточно прав"),
    404: ("not_found", "Не найдено"),
    405: ("method_not_allowed", "Метод не поддерживается"),
    413: ("too_large", "Слишком большой запрос"),
    429: ("rate_limited", "Слишком много запросов, попробуйте позже"),
}


def _error(status: int, code: str, detail: str, extra: dict[str, Any] | None = None) -> JSONResponse:
    payload: dict[str, Any] = {"detail": detail, "code": code}
    if extra:
        payload.update(extra)
    return JSONResponse(payload, status_code=status)


def _validation_message(errors: list[Any]) -> str:
    if not errors:
        return "Проверьте введённые данные"
    first = errors[0]
    loc = [str(p) for p in first.get("loc", []) if p not in ("body", "query", "path", "form")]
    field = ".".join(loc)
    kind = first.get("type", "")
    if kind == "missing":
        return f"Не заполнено обязательное поле: {field}" if field else "Не заполнены обязательные поля"
    msg = str(first.get("msg", ""))
    if msg.startswith("Value error, "):
        msg = msg.removeprefix("Value error, ")
        return f"{field}: {msg}" if field else msg
    return f"Некорректное значение поля {field}" if field else "Проверьте введённые данные"


ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": ErrorOut, "description": "Не выполнен вход"},
    403: {"model": ErrorOut, "description": "Недостаточно прав"},
    404: {"model": ErrorOut, "description": "Не найдено"},
    409: {"model": ErrorOut, "description": "Недопустимый переход статуса и другие конфликты"},
    422: {"model": ErrorOut, "description": "Ошибка в данных"},
    429: {"model": ErrorOut, "description": "Превышен лимит"},
}


def create_app() -> FastAPI:
    settings = get_settings()
    setup_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        log.info("backend started", extra={"vehicles_enabled": settings.vehicles_enabled})
        yield

    app = FastAPI(
        title="Дорожный Контроль — API",
        description=(
            "Приём заявок жителей Костромы о дорогах и зимней уборке: публичная карта, чат-бот, "
            'АРМ менеджера, исполнителя и администратора. Ошибки: `{"detail": "…", "code": "…"}`.'
        ),
        version="0.1.0",
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.exception_handler(AppError)
    async def app_error_handler(_: Request, exc: AppError) -> JSONResponse:
        return _error(exc.status_code, exc.code, exc.detail, exc.extra)

    @app.exception_handler(RequestValidationError)
    async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [
            {"loc": list(e.get("loc", [])), "type": e.get("type"), "msg": str(e.get("msg"))}
            for e in exc.errors()
        ]
        return _error(422, "validation_error", _validation_message(errors), {"errors": errors})

    @app.exception_handler(StarletteHTTPException)
    async def http_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code, detail = _HTTP_CODES.get(exc.status_code, ("error", "Ошибка"))
        return _error(exc.status_code, code, detail)

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception) -> JSONResponse:
        log.exception("unhandled error", extra={"error": type(exc).__name__})
        return _error(500, "internal_error", "Внутренняя ошибка сервера. Попробуйте позже")

    api = APIRouter(prefix="/api", responses=ERROR_RESPONSES)

    @api.get("/health", tags=["service"], summary="Проверка: сервис и база данных доступны")
    async def health(session: AsyncSession = Depends(get_session)) -> dict[str, str]:
        await session.execute(text("SELECT 1"))
        return {"status": "ok", "db": "ok"}

    for module in (auth, public, requests, files, notifications, arm, executor, reports, admin):
        api.include_router(module.router)
    app.include_router(api)
    return app


app = create_app()
