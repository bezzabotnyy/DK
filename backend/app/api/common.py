"""Общие помощники для роутеров: загрузка заявки, сериализация, вычисляемые признаки."""

import re
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.errors import AppError
from app.models import Category, Photo, Request, RequestEvent
from app.models.enums import REJECT_REASON_LABELS, STATUS_LABELS, Status
from app.schemas.common import CategoryBrief, PhotoOut
from app.services.settings_store import AppSettings
from app.services.timefmt import format_wait, minutes_between

NUMBER_RE = re.compile(r"^\d{4}-\d{4,6}$")


def check_number(number: str) -> str:
    number = number.strip()
    if not NUMBER_RE.match(number):
        raise AppError(404, "not_found", "Заявка не найдена")
    return number


async def get_request(
    session: AsyncSession,
    number: str,
    *,
    lock: bool = False,
    with_photos: bool = False,
    extra_where: Any = None,
) -> Request:
    query = (
        select(Request)
        .where(Request.number == check_number(number))
        .execution_options(populate_existing=True)
    )
    if extra_where is not None:
        query = query.where(extra_where)
    if with_photos:
        query = query.options(selectinload(Request.photos))
    if lock:
        query = query.with_for_update(of=Request)
    request = (await session.execute(query)).scalar_one_or_none()
    if request is None:
        raise AppError(404, "not_found", "Заявка не найдена")
    return request


def category_brief(category: Category) -> CategoryBrief:
    return CategoryBrief(
        id=category.id, code=category.code, name=category.name, short_name=category.short_name
    )


def photo_out(photo: Photo) -> PhotoOut:
    return PhotoOut(
        id=photo.id,
        kind=photo.kind,  # type: ignore[arg-type]
        created_at=photo.created_at,
        width=photo.width,
        height=photo.height,
        size=photo.size,
        url=f"/api/files/{photo.id}",
        thumb_url=f"/api/files/{photo.id}/thumb",
    )


def split_photos(photos: list[Photo]) -> tuple[list[PhotoOut], list[PhotoOut]]:
    before = [photo_out(p) for p in photos if p.kind == "before"]
    after = [photo_out(p) for p in photos if p.kind == "after"]
    return before, after


def mask_phone(phone: str | None) -> str | None:
    """«+7 900 000-00-41» → «+7 9•• •••-••-41»."""
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 11 and digits[0] in "78":
        national = digits[1:]
        return f"+7 {national[0]}•• •••-••-{national[-2:]}"
    if len(digits) >= 4:
        return "•" * (len(digits) - 2) + digits[-2:]
    return "••••"


def normalize_phone(phone: str | None) -> str | None:
    if phone is None:
        return None
    phone = phone.strip()
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 11 and digits[0] in "78":
        n = digits[1:]
        return f"+7 {n[0:3]} {n[3:6]}-{n[6:8]}-{n[8:10]}"
    if len(digits) == 10 and digits[0] == "9":
        return f"+7 {digits[0:3]} {digits[3:6]}-{digits[6:8]}-{digits[8:10]}"
    if 5 <= len(digits) <= 15:
        return phone
    raise AppError(422, "invalid_phone", "Некорректный номер телефона")


def status_since(request: Request) -> datetime:
    if request.status == Status.DONE and request.done_at:
        return request.done_at
    if request.status == Status.IN_PROGRESS and request.started_at:
        return request.started_at
    if request.status == Status.ASSIGNED and request.assigned_at:
        return request.assigned_at
    if request.status == Status.REJECTED and request.rejected_at:
        return request.rejected_at
    if request.verified_at:
        return request.verified_at
    return request.created_at


def waiting(request: Request, settings: AppSettings, now: datetime) -> tuple[int | None, str | None, bool]:
    """«Ждёт» — только для NEW: время с поступления; красное, если больше норматива назначения."""
    if request.status != Status.NEW:
        return None, None, False
    minutes = minutes_between(request.created_at, now)
    return int(minutes), format_wait(minutes), minutes > settings.assign_norm_minutes


def unseen_by_executor(request: Request, settings: AppSettings, now: datetime) -> bool:
    return bool(
        request.status == Status.ASSIGNED
        and request.executor_seen_at is None
        and request.assigned_at is not None
        and minutes_between(request.assigned_at, now) > settings.executor_seen_timeout_minutes
    )


def sla_overdue(request: Request, sla_hours: int, now: datetime) -> bool:
    if request.status == Status.REJECTED:
        return False
    end = request.done_at or now
    return minutes_between(request.created_at, end) > sla_hours * 60


def on_public_map(request: Request, settings: AppSettings, now: datetime) -> bool:
    if request.verified_at is None or request.status == Status.REJECTED:
        return False
    if request.status == Status.DONE:
        return bool(request.done_at and (now - request.done_at).days < settings.done_visible_days)
    return True


def reject_label(request: Request) -> str | None:
    return REJECT_REASON_LABELS.get(request.reject_reason) if request.reject_reason else None


def event_text(event: RequestEvent) -> str:
    d = event.data or {}
    match event.action:
        case "created":
            return "Заявка создана в чат-боте, жителю отправлен номер"
        case "contractor_suggested":
            name = d.get("contractor_name") or "—"
            return f"Предложен исполнитель по закреплению улиц: {name}"
        case "verified":
            return "Проверена, заявка появилась на публичной карте"
        case "rejected":
            text = f"Отклонена: {d.get('reason_label') or REJECT_REASON_LABELS.get(d.get('reason', ''), '')}"
            return text + (f" — {d['comment']}" if d.get("comment") else "")
        case "assigned":
            return f"Назначен исполнитель: {d.get('contractor_name')}"
        case "auto_assigned":
            return f"Автоназначение по закреплению улиц: {d.get('contractor_name')}"
        case "reassigned":
            return f"Переназначена: {d.get('previous_contractor_name') or '—'} → {d.get('contractor_name')}"
        case "executor_seen":
            return "Исполнитель открыл заявку"
        case "started":
            return f"Статус «{STATUS_LABELS['IN_PROGRESS']}»: исполнитель начал работы"
        case "photo_added":
            return "Добавлено фото «После»" if d.get("kind") == "after" else "Добавлено фото «До»"
        case "completed":
            return f"Статус «{STATUS_LABELS['DONE']}»: работы завершены"
        case "declined_by_executor":
            return f"Исполнитель отказался ({d.get('contractor_name') or '—'}): {d.get('comment', '')}"
        case "category_changed":
            return f"Категория изменена: {d.get('from')} → {d.get('to')}"
        case "title_changed":
            return f"Название изменено: «{d.get('to')}»"
        case "pii_viewed":
            return "Просмотрен телефон жителя"
    return event.action
