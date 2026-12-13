import asyncio
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import normalize_phone
from app.core.config import get_settings
from app.core.deps import client_ip, get_current_user
from app.core.errors import AppError, unauthorized
from app.core.ratelimit import login_limiter, register_limiter
from app.core.security import (
    create_access_token,
    hash_password,
    hash_refresh_token,
    new_refresh_token,
    verify_password,
)
from app.db.session import get_session
from app.models import Contractor, RefreshToken, User
from app.models.enums import Role
from app.schemas.auth import ChangePasswordIn, LoginIn, MeOut, MePatch, RegisterIn, TokenOut
from app.schemas.common import ContractorBrief, OkOut
from app.services.timefmt import now_utc

router = APIRouter(prefix="/auth", tags=["auth"])

_DUMMY_HASH = hash_password("dummy-password-for-timing")


async def me_out(session: AsyncSession, user: User) -> MeOut:
    contractor = await session.get(Contractor, user.contractor_id) if user.contractor_id else None
    return MeOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        role=user.role,  # type: ignore[arg-type]
        contractor=ContractorBrief(id=contractor.id, name=contractor.name) if contractor else None,
        notify_in_bot=user.notify_in_bot,
        must_change_password=user.must_change_password,
        pd_consent_at=user.pd_consent_at,
        pd_policy_version=user.pd_policy_version,
    )


def _set_refresh_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        settings.refresh_cookie_name,
        token,
        max_age=settings.refresh_token_ttl_days * 24 * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/api/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(settings.refresh_cookie_name, path="/api/auth")


async def _issue(session: AsyncSession, response: Response, user: User) -> TokenOut:
    settings = get_settings()
    token, token_hash = new_refresh_token()
    session.add(
        RefreshToken(
            user_id=user.id,
            token_hash=token_hash,
            expires_at=now_utc() + timedelta(days=settings.refresh_token_ttl_days),
        )
    )
    _set_refresh_cookie(response, token)
    return TokenOut(
        access_token=create_access_token(user.id, user.role),
        expires_in=settings.access_token_ttl_minutes * 60,
        user=await me_out(session, user),
    )


@router.post("/register", response_model=TokenOut, status_code=201, summary="Регистрация жителя")
async def register(
    body: RegisterIn, request: Request, response: Response, session: AsyncSession = Depends(get_session)
) -> TokenOut:
    register_limiter.check(client_ip(request))
    if not body.pd_consent:
        raise AppError(422, "consent_required", "Нужно согласие на обработку персональных данных")
    exists = await session.scalar(select(User.id).where(func.lower(User.email) == body.email))
    if exists:
        raise AppError(409, "email_taken", "Пользователь с таким e-mail уже зарегистрирован")
    now = now_utc()
    user = User(
        email=body.email,
        password_hash=await asyncio.to_thread(hash_password, body.password),
        full_name=body.full_name.strip(),
        phone=normalize_phone(body.phone),
        role=Role.resident,
        pd_consent_at=now,
        pd_policy_version=get_settings().pd_policy_version,
        last_login_at=now,
    )
    session.add(user)
    try:
        await session.flush()
    except IntegrityError as exc:
        # Две одновременные регистрации с одним e-mail: проверка выше уже не спасёт,
        # срабатывает уникальный индекс — отвечаем 409, а не 500.
        await session.rollback()
        raise AppError(409, "email_taken", "Пользователь с таким e-mail уже зарегистрирован") from exc
    out = await _issue(session, response, user)
    await session.commit()
    return out


@router.post("/login", response_model=TokenOut, summary="Вход по e-mail и паролю")
async def login(
    body: LoginIn, request: Request, response: Response, session: AsyncSession = Depends(get_session)
) -> TokenOut:
    # Лимит — 5 неудачных попыток в минуту на пару IP + e-mail; успешные входы не считаются
    limit_key = f"{client_ip(request)}|{body.email}"
    login_limiter.ensure_not_blocked(limit_key, "Слишком много попыток входа. Подождите минуту")
    user = (
        await session.execute(select(User).where(func.lower(User.email) == body.email))
    ).scalar_one_or_none()
    if user is None:
        await asyncio.to_thread(verify_password, body.password, _DUMMY_HASH)  # одинаковое время ответа
        login_limiter.record(limit_key)
        raise AppError(401, "invalid_credentials", "Неверный e-mail или пароль")
    if not await asyncio.to_thread(verify_password, body.password, user.password_hash):
        login_limiter.record(limit_key)
        raise AppError(401, "invalid_credentials", "Неверный e-mail или пароль")
    if not user.is_active:
        raise AppError(403, "user_inactive", "Учётная запись отключена. Обратитесь к администратору")
    user.last_login_at = now_utc()
    out = await _issue(session, response, user)
    await session.commit()
    return out


@router.post("/refresh", response_model=TokenOut, summary="Обновить access-токен по cookie")
async def refresh(
    request: Request, response: Response, session: AsyncSession = Depends(get_session)
) -> TokenOut:
    settings = get_settings()
    token = request.cookies.get(settings.refresh_cookie_name)
    if not token:
        raise unauthorized()
    row = (
        await session.execute(
            select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(token)).with_for_update()
        )
    ).scalar_one_or_none()
    now = now_utc()
    if row is None or row.revoked_at is not None or row.expires_at <= now:
        _clear_refresh_cookie(response)
        raise unauthorized("Сессия истекла, войдите снова")
    user = await session.get(User, row.user_id)
    if user is None or not user.is_active:
        raise unauthorized("Учётная запись недоступна")
    row.revoked_at = now  # ротация: каждый refresh выдаёт новый токен
    out = await _issue(session, response, user)
    await session.commit()
    return out


@router.post("/logout", response_model=OkOut, summary="Выход")
async def logout(request: Request, response: Response, session: AsyncSession = Depends(get_session)) -> OkOut:
    settings = get_settings()
    token = request.cookies.get(settings.refresh_cookie_name)
    if token:
        await session.execute(
            update(RefreshToken)
            .where(RefreshToken.token_hash == hash_refresh_token(token), RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now_utc())
        )
        await session.commit()
    _clear_refresh_cookie(response)
    return OkOut()


@router.get("/me", response_model=MeOut, summary="Текущий пользователь")
async def get_me(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> MeOut:
    return await me_out(session, user)


@router.patch("/me", response_model=MeOut, summary="Изменить имя, телефон, настройки уведомлений")
async def patch_me(
    body: MePatch, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> MeOut:
    user = await session.merge(user)
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if "phone" in body.model_fields_set:
        user.phone = normalize_phone(body.phone)
    if body.notify_in_bot is not None:
        user.notify_in_bot = body.notify_in_bot
    if body.pd_consent and user.pd_consent_at is None:
        user.pd_consent_at = now_utc()
        user.pd_policy_version = get_settings().pd_policy_version
    await session.commit()
    return await me_out(session, user)


@router.post("/change-password", response_model=OkOut, summary="Сменить пароль")
async def change_password(
    body: ChangePasswordIn,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> OkOut:
    user = await session.merge(user)
    if not await asyncio.to_thread(verify_password, body.current_password, user.password_hash):
        raise AppError(422, "invalid_password", "Текущий пароль указан неверно")
    if body.current_password == body.new_password:
        raise AppError(422, "same_password", "Новый пароль должен отличаться от текущего")
    user.password_hash = await asyncio.to_thread(hash_password, body.new_password)
    user.must_change_password = False
    # Смена пароля должна выкидывать чужие сессии: украденная refresh-cookie перестаёт работать.
    # Свою текущую сессию оставляем, иначе пользователя выкинет из только что открытого АРМ.
    current = request.cookies.get(get_settings().refresh_cookie_name)
    revoke = update(RefreshToken).where(
        RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)
    )
    if current:
        revoke = revoke.where(RefreshToken.token_hash != hash_refresh_token(current))
    await session.execute(revoke.values(revoked_at=now_utc()))
    await session.commit()
    return OkOut()
