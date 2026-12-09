from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db.session import get_session
from app.models import Notification, Request, User
from app.schemas.admin import NotificationOut, NotificationsOut, ReadIn, UnreadOut
from app.schemas.common import OkOut
from app.services.timefmt import now_utc

router = APIRouter(prefix="/notifications", tags=["notifications"])


async def _unread(session: AsyncSession, user: User) -> int:
    value = await session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
    )
    return int(value or 0)


@router.get("", response_model=NotificationsOut, summary="Уведомления текущего пользователя")
async def list_notifications(
    since: datetime | None = Query(default=None, description="Только созданные после этого момента"),
    unread_only: bool = False,
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> NotificationsOut:
    query = (
        select(Notification, Request.number)
        .outerjoin(Request, Request.id == Notification.request_id)
        .where(Notification.user_id == user.id)
    )
    if since is not None:
        query = query.where(Notification.created_at > since)
    if unread_only:
        query = query.where(Notification.read_at.is_(None))
    rows = (await session.execute(query.order_by(Notification.created_at.desc()).limit(limit))).all()
    items = [
        NotificationOut(
            id=n.id,
            kind=n.kind,  # type: ignore[arg-type]
            title=n.title,
            body=n.body,
            link=n.link,
            status=n.status,
            request_number=number,
            created_at=n.created_at,
            read_at=n.read_at,
        )
        for n, number in rows
    ]
    return NotificationsOut(items=items, total=len(items), unread=await _unread(session, user))


@router.get("/unread-count", response_model=UnreadOut, summary="Число непрочитанных")
async def unread_count(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> UnreadOut:
    return UnreadOut(unread=await _unread(session, user))


@router.post("/read", response_model=OkOut, summary="Отметить прочитанными (ids или all)")
async def mark_read(
    body: ReadIn, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> OkOut:
    query = update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))
    if not body.all:
        if not body.ids:
            return OkOut()
        query = query.where(Notification.id.in_(body.ids))
    await session.execute(query.values(read_at=now_utc()))
    await session.commit()
    return OkOut()
