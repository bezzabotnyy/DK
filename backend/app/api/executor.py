"""АРМ исполнителя: только заявки своей организации."""

import asyncio
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy import and_, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.common import category_brief, get_request, split_photos
from app.api.requests import read_upload
from app.core.deps import require_executor
from app.core.errors import AppError
from app.db.session import get_session
from app.models import Category, Contractor, Request, User
from app.models.enums import PhotoKind, Status
from app.schemas.common import ContractorBrief, PhotoOut
from app.schemas.requests import DeclineIn, ExecutorCounts, ExecutorItem, ExecutorListOut
from app.services import request_flow
from app.services.mailer import commit
from app.services.photos import process_image

router = APIRouter(prefix="/executor", tags=["executor"])

Tab = Literal["assigned", "in_progress", "done"]
_TAB: dict[str, Status] = {
    "assigned": Status.ASSIGNED,
    "in_progress": Status.IN_PROGRESS,
    "done": Status.DONE,
}


def _item(request: Request, category: Category) -> ExecutorItem:
    before, after = split_photos(list(request.photos))
    return ExecutorItem(
        number=request.number,
        title=request.title,
        category=category_brief(category),
        status=request.status,  # type: ignore[arg-type]
        address=request.address,
        address_note=request.address_note,
        comment=request.comment,
        lat=request.lat,
        lon=request.lon,
        created_at=request.created_at,
        assigned_at=request.assigned_at,
        executor_seen_at=request.executor_seen_at,
        started_at=request.started_at,
        done_at=request.done_at,
        photos_before=before,
        photos_after=after,
    )


async def _own(session: AsyncSession, number: str, user: User, lock: bool = False) -> Request:
    """Заявка чужой организации — 404: исполнитель не должен узнавать о ней."""
    if user.contractor_id is None:
        raise AppError(404, "not_found", "Заявка не найдена")
    return await get_request(
        session,
        number,
        lock=lock,
        with_photos=True,
        extra_where=and_(
            Request.contractor_id == user.contractor_id,
            # Отклонённую заявку исполнитель больше не ведёт: contractor_id остался для истории
            Request.status != Status.REJECTED,
        ),
    )


async def _out(session: AsyncSession, request: Request) -> ExecutorItem:
    fresh = await get_request(session, request.number, with_photos=True)
    category = await session.get(Category, fresh.category_id)
    assert category is not None
    return _item(fresh, category)


@router.get("/requests", response_model=ExecutorListOut, summary="Заявки моей организации")
async def list_requests(
    tab: Tab = "assigned",
    user: User = Depends(require_executor),
    session: AsyncSession = Depends(get_session),
) -> ExecutorListOut:
    contractor = await session.get(Contractor, user.contractor_id) if user.contractor_id else None
    if contractor is None:
        raise AppError(403, "no_contractor", "Исполнитель не привязан к организации")
    counts_row = (
        await session.execute(
            select(
                func.count(case((Request.status == Status.ASSIGNED, 1))),
                func.count(case((Request.status == Status.IN_PROGRESS, 1))),
                func.count(case((Request.status == Status.DONE, 1))),
            ).where(Request.contractor_id == contractor.id)
        )
    ).one()
    order = Request.done_at.desc() if tab == "done" else Request.assigned_at.asc()
    rows = (
        await session.execute(
            select(Request, Category)
            .join(Category, Category.id == Request.category_id)
            .where(Request.contractor_id == contractor.id, Request.status == _TAB[tab])
            .options(selectinload(Request.photos))
            .order_by(order)
            .limit(200)
        )
    ).all()
    items = [_item(r, c) for r, c in rows]
    return ExecutorListOut(
        items=items,
        total=len(items),
        counts=ExecutorCounts(assigned=counts_row[0], in_progress=counts_row[1], done=counts_row[2]),
        contractor=ContractorBrief(id=contractor.id, name=contractor.name),
    )


@router.get(
    "/requests/{number}", response_model=ExecutorItem, summary="Карточка (отмечает «исполнитель открыл»)"
)
async def get_one(
    number: str, user: User = Depends(require_executor), session: AsyncSession = Depends(get_session)
) -> ExecutorItem:
    request = await _own(session, number, user, lock=True)
    if await request_flow.mark_seen(session, request, user):
        await commit(session)
    return await _out(session, request)


@router.post("/requests/{number}/start", response_model=ExecutorItem, summary="Взять в работу")
async def start(
    number: str, user: User = Depends(require_executor), session: AsyncSession = Depends(get_session)
) -> ExecutorItem:
    request = await _own(session, number, user, lock=True)
    await request_flow.start(session, request, user)
    await commit(session)
    return await _out(session, request)


@router.post("/requests/{number}/complete", response_model=ExecutorItem, summary="Отметить выполненной")
async def complete(
    number: str, user: User = Depends(require_executor), session: AsyncSession = Depends(get_session)
) -> ExecutorItem:
    request = await _own(session, number, user, lock=True)
    await request_flow.complete(session, request, user)
    await commit(session)
    return await _out(session, request)


@router.post("/requests/{number}/decline", response_model=ExecutorItem, summary="Не могу выполнить")
async def decline(
    number: str,
    body: DeclineIn,
    user: User = Depends(require_executor),
    session: AsyncSession = Depends(get_session),
) -> ExecutorItem:
    request = await _own(session, number, user, lock=True)
    await request_flow.decline(session, request, user, body.comment)
    await commit(session)
    category = await session.get(Category, request.category_id)
    assert category is not None
    fresh = await get_request(session, number, with_photos=True)
    return _item(fresh, category)


@router.post(
    "/requests/{number}/photos",
    response_model=PhotoOut,
    status_code=201,
    summary="Загрузить фото «После» или «До»",
)
async def upload_photo(
    number: str,
    photo: UploadFile = File(...),
    kind: Literal["after", "before"] = Form(default="after"),
    user: User = Depends(require_executor),
    session: AsyncSession = Depends(get_session),
) -> PhotoOut:
    request = await _own(session, number, user, lock=True)
    processed = await asyncio.to_thread(process_image, await read_upload(photo))
    created = await request_flow.add_photo(session, request, user, PhotoKind(kind), processed)
    await commit(session)
    from app.api.common import photo_out

    return photo_out(created)
