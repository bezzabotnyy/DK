from typing import Any


class AppError(Exception):
    """Ошибка API в едином формате: {"detail": "по-русски", "code": "machine_code"}."""

    def __init__(self, status_code: int, code: str, detail: str, extra: dict[str, Any] | None = None):
        super().__init__(detail)
        self.status_code = status_code
        self.code = code
        self.detail = detail
        self.extra = extra or {}


def not_found(detail: str = "Не найдено") -> AppError:
    return AppError(404, "not_found", detail)


def forbidden(detail: str = "Недостаточно прав") -> AppError:
    return AppError(403, "forbidden", detail)


def unauthorized(detail: str = "Требуется вход в систему") -> AppError:
    return AppError(401, "unauthorized", detail)


def conflict(code: str, detail: str) -> AppError:
    return AppError(409, code, detail)


def bad_request(code: str, detail: str) -> AppError:
    return AppError(400, code, detail)


def unprocessable(code: str, detail: str) -> AppError:
    return AppError(422, code, detail)


def too_many(
    detail: str = "Слишком много запросов, попробуйте позже", code: str = "rate_limited"
) -> AppError:
    return AppError(429, code, detail)
