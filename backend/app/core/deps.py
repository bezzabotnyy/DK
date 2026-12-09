import uuid
from collections.abc import Awaitable, Callable

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, forbidden, unauthorized
from app.core.security import decode_access_token
from app.db.session import get_session
from app.models import User
from app.models.enums import Role

_bearer = HTTPBearer(auto_error=False)

SessionDep = Depends(get_session)


async def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_session),
) -> User | None:
    if credentials is None or credentials.scheme.lower() != "bearer":
        return None
    payload = decode_access_token(credentials.credentials)
    if payload is None:
        raise unauthorized("Сессия истекла, войдите снова")
    try:
        user_id = uuid.UUID(str(payload.get("sub")))
    except ValueError as exc:
        raise unauthorized() from exc
    user = await session.get(User, user_id)
    if user is None or not user.is_active:
        raise unauthorized("Учётная запись недоступна")
    return user


async def get_current_user(user: User | None = Depends(get_optional_user)) -> User:
    if user is None:
        raise unauthorized()
    return user


def require_roles(*roles: Role) -> Callable[..., Awaitable[User]]:
    """Зависимость: пользователь вошёл, сменил временный пароль и имеет одну из ролей."""

    allowed = {r.value for r in roles}

    async def dependency(user: User = Depends(get_current_user)) -> User:
        if user.must_change_password:
            raise AppError(403, "password_change_required", "Сначала смените временный пароль")
        if user.role not in allowed:
            raise forbidden()
        return user

    return dependency


require_resident = require_roles(Role.resident)
require_executor = require_roles(Role.executor)
require_staff = require_roles(Role.manager, Role.admin)
require_admin = require_roles(Role.admin)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"
