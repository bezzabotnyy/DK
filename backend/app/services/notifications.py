"""Уведомления о событиях заявки (SPEC §7).

Житель получает сообщения в чат-бот и колокольчик портала (если включён notify_in_bot),
исполнители — уведомление в АРМ и письмо, менеджеры и админы — уведомления о новых заявках и отказах.
"""

import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import Category, Contractor, Notification, Request, User
from app.models.enums import (
    REJECT_REASON_LABELS,
    STATUS_LABELS,
    NotificationKind,
    Role,
    Status,
)
from app.services.mailer import queue_email


def _add(
    session: AsyncSession,
    user_ids: Iterable[uuid.UUID],
    *,
    kind: NotificationKind,
    title: str,
    body: str,
    link: str | None,
    request: Request | None,
    status: str | None = None,
) -> None:
    for user_id in set(user_ids):
        session.add(
            Notification(
                user_id=user_id,
                request_id=request.id if request else None,
                kind=kind.value,
                title=title,
                body=body,
                link=link,
                status=status,
            )
        )


async def _resident(session: AsyncSession, request: Request) -> User | None:
    author = await session.get(User, request.author_id)
    if author is None or not author.notify_in_bot:
        return None
    return author


async def notify_resident(
    session: AsyncSession, request: Request, body: str, title: str | None = None
) -> None:
    """Сообщение жителю о смене статуса. Если житель выключил сообщения — не пишем ничего."""
    author = await _resident(session, request)
    if author is None:
        return
    _add(
        session,
        [author.id],
        kind=NotificationKind.status_changed,
        title=title or f"Заявка № {request.number}",
        body=body,
        link=f"/cabinet/{request.number}",
        request=request,
        status=request.status,
    )


async def staff_ids(session: AsyncSession) -> list[uuid.UUID]:
    rows = await session.execute(
        select(User.id).where(User.role.in_([Role.manager, Role.admin]), User.is_active.is_(True))
    )
    return list(rows.scalars().all())


async def executors_of(session: AsyncSession, contractor_id: uuid.UUID) -> list[User]:
    rows = await session.execute(
        select(User).where(
            User.role == Role.executor, User.contractor_id == contractor_id, User.is_active.is_(True)
        )
    )
    return list(rows.scalars().all())


async def on_created(session: AsyncSession, request: Request, category: Category) -> None:
    await notify_resident(
        session,
        request,
        title=f"Заявка принята № {request.number}",
        body="Статус «Новая». По номеру можно узнать статус, а я напишу, когда он изменится.",
    )
    _add(
        session,
        await staff_ids(session),
        kind=NotificationKind.new_request,
        title=f"Новая заявка № {request.number}",
        body=f"{category.short_name} · {request.address}",
        link=f"/arm/requests/{request.number}",
        request=request,
        status=request.status,
    )


async def on_verified(session: AsyncSession, request: Request) -> None:
    await notify_resident(session, request, "Заявка проверена менеджером и появилась на карте работ.")


async def on_assigned(
    session: AsyncSession, request: Request, contractor: Contractor, category: Category
) -> None:
    await notify_resident(session, request, f"Исполнитель: {contractor.name}")
    executors = await executors_of(session, contractor.id)
    link = f"/executor/{request.number}"
    _add(
        session,
        [u.id for u in executors],
        kind=NotificationKind.request_assigned,
        title=f"Новая заявка № {request.number}",
        body=f"{category.short_name} · {request.address}",
        link=link,
        request=request,
        status=request.status,
    )
    url = get_settings().public_base_url.rstrip("/") + link
    subject = f"Назначена заявка № {request.number}"
    text = (
        f"Вашей организации назначена заявка № {request.number}.\n\n"
        f"Категория: {category.name}\n"
        f"Адрес: {request.address}"
        + (f" ({request.address_note})" if request.address_note else "")
        + f"\n\nОткрыть заявку: {url}\n"
    )
    queue_email(session, contractor.email, subject, text)
    for executor in executors:
        queue_email(session, executor.email, subject, text)


async def on_started(session: AsyncSession, request: Request) -> None:
    await notify_resident(
        session, request, "Бригада выехала на место. Когда работу закончат, пришлю фото «После»."
    )


async def on_completed(session: AsyncSession, request: Request) -> None:
    await notify_resident(
        session, request, "Работы завершены. Фото «После» можно посмотреть в личном кабинете."
    )


async def on_rejected(session: AsyncSession, request: Request) -> None:
    reason = REJECT_REASON_LABELS.get(request.reject_reason or "", "не указана")
    body = f"Причина: {reason}."
    if request.reject_comment:
        body += f" {request.reject_comment}"
    await notify_resident(session, request, body)


async def on_declined(session: AsyncSession, request: Request, contractor: Contractor, comment: str) -> None:
    _add(
        session,
        await staff_ids(session),
        kind=NotificationKind.executor_declined,
        title=f"Исполнитель отказался от заявки № {request.number}",
        body=f"{contractor.name}: {comment}",
        link=f"/arm/requests/{request.number}",
        request=request,
        status=request.status,
    )
    await notify_resident(
        session, request, "Исполнитель не смог взять заявку. Менеджер назначит другого исполнителя."
    )


def status_label(status: str) -> str:
    return STATUS_LABELS.get(status, status)


__all__ = ["Status", "on_assigned", "on_completed", "on_created", "on_declined", "on_rejected"]
