"""Администратор: сотрудники и роли, справочник категорий, настройки."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import normalize_phone
from app.core.deps import require_admin
from app.core.errors import AppError
from app.core.security import hash_password
from app.db.session import get_session
from app.models import Category, Contractor, RefreshToken, User
from app.models.enums import Role
from app.schemas.admin import (
    AdminUserCreate,
    AdminUserOut,
    AdminUserPatch,
    AdminUsersOut,
    CategoryIn,
    CategoryPatch,
    CityBBox,
    SettingsOut,
    SettingsPatch,
)
from app.schemas.common import CategoryOut, ContractorBrief
from app.services.settings_store import AppSettings, load_settings, save_settings
from app.services.timefmt import now_utc

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])


async def _user_out(session: AsyncSession, user: User) -> AdminUserOut:
    contractor = await session.get(Contractor, user.contractor_id) if user.contractor_id else None
    return AdminUserOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        role=user.role,  # type: ignore[arg-type]
        contractor=ContractorBrief(id=contractor.id, name=contractor.name) if contractor else None,
        is_active=user.is_active,
        must_change_password=user.must_change_password,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


async def _check_contractor(session: AsyncSession, role: str, contractor_id: uuid.UUID | None) -> None:
    if role == Role.executor:
        if contractor_id is None:
            raise AppError(422, "contractor_required", "Для исполнителя укажите организацию")
        contractor = await session.get(Contractor, contractor_id)
        if contractor is None or not contractor.is_active:
            raise AppError(422, "invalid_contractor", "Организация не найдена или неактивна")


@router.get("/users", response_model=AdminUsersOut, summary="Пользователи")
async def list_users(
    role: Literal["resident", "executor", "manager", "admin"] | None = None,
    q: str | None = Query(default=None, max_length=100),
    staff_only: bool = False,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
) -> AdminUsersOut:
    query = select(User)
    if role:
        query = query.where(User.role == role)
    if staff_only:
        query = query.where(User.role != Role.resident)
    if q:
        like = f"%{q.strip()}%"
        query = query.where(or_(User.email.ilike(like), User.full_name.ilike(like)))
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = (
        await session.execute(
            query.order_by(User.role, User.full_name).offset((page - 1) * page_size).limit(page_size)
        )
    ).scalars()
    return AdminUsersOut(
        items=[await _user_out(session, u) for u in rows], total=total, page=page, page_size=page_size
    )


@router.post("/users", response_model=AdminUserOut, status_code=201, summary="Создать сотрудника")
async def create_user(body: AdminUserCreate, session: AsyncSession = Depends(get_session)) -> AdminUserOut:
    await _check_contractor(session, body.role, body.contractor_id)
    exists = await session.scalar(select(User.id).where(func.lower(User.email) == body.email))
    if exists:
        raise AppError(409, "email_taken", "Пользователь с таким e-mail уже есть")
    user = User(
        email=body.email,
        password_hash=hash_password(body.password),
        full_name=body.full_name.strip(),
        phone=normalize_phone(body.phone),
        role=body.role,
        contractor_id=body.contractor_id if body.role == Role.executor else None,
        must_change_password=True,  # временный пароль — сменить при первом входе
    )
    session.add(user)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise AppError(409, "email_taken", "Пользователь с таким e-mail уже есть") from exc
    out = await _user_out(session, user)
    await session.commit()
    return out


@router.patch("/users/{user_id}", response_model=AdminUserOut, summary="Изменить пользователя, роль, пароль")
async def patch_user(
    user_id: uuid.UUID,
    body: AdminUserPatch,
    admin: User = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AdminUserOut:
    user = await session.get(User, user_id)
    if user is None:
        raise AppError(404, "not_found", "Пользователь не найден")
    if user.id == admin.id and (body.is_active is False or (body.role and body.role != Role.admin)):
        raise AppError(409, "self_lockout", "Нельзя отключить себя или снять с себя роль администратора")
    if user.role == Role.resident and body.role is not None:
        raise AppError(409, "resident_role", "Роль жителя не меняется: сотрудников создаёт администратор")
    new_role = body.role or user.role
    new_contractor = body.contractor_id if "contractor_id" in body.model_fields_set else user.contractor_id
    if new_role == Role.executor:
        await _check_contractor(session, new_role, new_contractor)
    else:
        new_contractor = None
    user.role = new_role
    user.contractor_id = new_contractor
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if "phone" in body.model_fields_set:
        user.phone = normalize_phone(body.phone)
    if body.is_active is not None:
        user.is_active = body.is_active
    if body.reset_password:
        user.password_hash = hash_password(body.reset_password)
        user.must_change_password = True
    if body.reset_password or body.is_active is False:
        # Сброс пароля и отключение завершают все сессии пользователя
        tokens = (
            await session.execute(
                select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
            )
        ).scalars()
        for token in tokens:
            token.revoked_at = now_utc()
    await session.flush()
    out = await _user_out(session, user)
    await session.commit()
    return out


@router.get("/categories", response_model=list[CategoryOut], summary="Справочник категорий (все)")
async def list_categories(session: AsyncSession = Depends(get_session)) -> list[CategoryOut]:
    rows = (await session.execute(select(Category).order_by(Category.sort, Category.name))).scalars()
    return [CategoryOut.model_validate(c, from_attributes=True) for c in rows]


@router.post("/categories", response_model=CategoryOut, status_code=201, summary="Добавить категорию")
async def create_category(body: CategoryIn, session: AsyncSession = Depends(get_session)) -> CategoryOut:
    category = Category(**body.model_dump())
    session.add(category)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise AppError(409, "duplicate", "Категория с таким кодом уже есть") from exc
    out = CategoryOut.model_validate(category, from_attributes=True)
    await session.commit()
    return out


@router.patch("/categories/{category_id}", response_model=CategoryOut, summary="Изменить категорию")
async def patch_category(
    category_id: uuid.UUID, body: CategoryPatch, session: AsyncSession = Depends(get_session)
) -> CategoryOut:
    category = await session.get(Category, category_id)
    if category is None:
        raise AppError(404, "not_found", "Категория не найдена")
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(category, field, value)
    await session.flush()
    out = CategoryOut.model_validate(category, from_attributes=True)
    await session.commit()
    return out


def _settings_out(settings: AppSettings) -> SettingsOut:
    return SettingsOut(
        assign_norm_minutes=settings.assign_norm_minutes,
        executor_seen_timeout_minutes=settings.executor_seen_timeout_minutes,
        max_requests_per_day=settings.max_requests_per_day,
        done_visible_days=settings.done_visible_days,
        city_bbox=CityBBox(**settings.city_bbox),
    )


@router.get("/settings", response_model=SettingsOut, summary="Настройки")
async def get_settings_values(session: AsyncSession = Depends(get_session)) -> SettingsOut:
    return _settings_out(await load_settings(session))


@router.patch("/settings", response_model=SettingsOut, summary="Изменить настройки")
async def patch_settings(body: SettingsPatch, session: AsyncSession = Depends(get_session)) -> SettingsOut:
    changes = body.model_dump(exclude_unset=True)
    bbox = changes.get("city_bbox")
    if bbox and (bbox["south"] >= bbox["north"] or bbox["west"] >= bbox["east"]):
        raise AppError(422, "invalid_bbox", "Рамка города: юг меньше севера, запад меньше востока")
    settings = await save_settings(session, changes)
    await session.commit()
    return _settings_out(settings)
