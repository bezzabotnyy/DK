"""Заявки жителя: создание (из чат-бота), список и карточка «Мои заявки»."""

import asyncio
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.common import category_brief, get_request, on_public_map, reject_label, split_photos
from app.core.deps import require_resident
from app.core.errors import AppError
from app.db.session import get_session
from app.models import Category, Contractor, Photo, Request, User
from app.models.enums import LocationSource, Status
from app.schemas.requests import CreatedOut, MyCounts, MyRequestDetail, MyRequestItem, MyRequestsOut
from app.services import request_flow
from app.services.mailer import commit
from app.services.photos import MAX_BYTES, MAX_PHOTOS_PER_REQUEST, process_image
from app.services.settings_store import load_settings
from app.services.timefmt import now_utc

router = APIRouter(prefix="/requests", tags=["resident"])

MyFilter = Literal["new", "in_progress", "done", "rejected"]

_FILTERS: dict[str, list[Status]] = {
    "new": [Status.NEW],
    "in_progress": [Status.ASSIGNED, Status.IN_PROGRESS],
    "done": [Status.DONE],
    "rejected": [Status.REJECTED],
}


async def read_upload(upload: UploadFile) -> bytes:
    data = await upload.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise AppError(422, "file_too_large", "Фото больше 10 МБ")
    return data


@router.post("", response_model=CreatedOut, status_code=201, summary="Создать заявку (чат-бот)")
async def create_request(
    category_id: uuid.UUID = Form(...),
    lat: float = Form(..., ge=-90, le=90),
    lon: float = Form(..., ge=-180, le=180),
    address: str = Form(..., min_length=1, max_length=300),
    location_source: LocationSource = Form(...),
    pd_consent: bool = Form(...),
    submission_id: str | None = Form(default=None, min_length=1, max_length=100),
    address_note: str | None = Form(default=None, max_length=300),
    comment: str | None = Form(default=None, max_length=1000),
    photos: list[UploadFile] = File(default=[], description="1–5 фото: JPEG, PNG или WebP, до 10 МБ"),
    user: User = Depends(require_resident),
    session: AsyncSession = Depends(get_session),
) -> CreatedOut:
    if not pd_consent:
        raise AppError(
            422, "consent_required", "Без согласия на обработку персональных данных заявку принять нельзя"
        )
    if not photos:
        raise AppError(422, "photo_required", "Без фото заявку принять нельзя")
    if len(photos) > MAX_PHOTOS_PER_REQUEST:
        raise AppError(422, "too_many_photos", "Можно приложить не больше 5 фото")
    # Сжатие фото — CPU-работа: в отдельном потоке, чтобы не останавливать event loop
    # (иначе на время загрузки перестаёт отвечать и поллинг АРМ).
    processed = [await asyncio.to_thread(process_image, await read_upload(p)) for p in photos]
    request = await request_flow.create_request(
        session,
        user,
        request_flow.NewRequestData(
            category_id=category_id,
            lat=lat,
            lon=lon,
            address=address,
            address_note=address_note,
            comment=comment,
            location_source=location_source.value,
            pd_consent=pd_consent,
            submission_id=submission_id,
        ),
        processed,
    )
    number = request.number
    status = request.status
    await commit(session)
    # Повторная доставка того же черновика возвращает реальный статус: заявку могли уже проверить
    return CreatedOut(number=number, status=status)  # type: ignore[arg-type]


@router.get("/my", response_model=MyRequestsOut, summary="Мои заявки")
async def my_requests(
    status: MyFilter | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    user: User = Depends(require_resident),
    session: AsyncSession = Depends(get_session),
) -> MyRequestsOut:
    counts_row = (
        await session.execute(
            select(
                func.count(),
                func.count(case((Request.status == Status.NEW, 1))),
                func.count(case((Request.status.in_([Status.ASSIGNED, Status.IN_PROGRESS]), 1))),
                func.count(case((Request.status == Status.DONE, 1))),
                func.count(case((Request.status == Status.REJECTED, 1))),
            ).where(Request.author_id == user.id)
        )
    ).one()
    counts = MyCounts(
        all=counts_row[0],
        new=counts_row[1],
        in_progress=counts_row[2],
        done=counts_row[3],
        rejected=counts_row[4],
    )

    query = (
        select(Request, Category)
        .join(Category, Category.id == Request.category_id)
        .where(Request.author_id == user.id)
        .options(selectinload(Request.photos))
    )
    if status:
        query = query.where(Request.status.in_(_FILTERS[status]))
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = (
        await session.execute(
            query.order_by(Request.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
        )
    ).all()
    items = []
    for r, c in rows:
        before = [p for p in r.photos if p.kind == "before"]
        items.append(
            MyRequestItem(
                number=r.number,
                title=r.title,
                category=category_brief(c),
                status=r.status,  # type: ignore[arg-type]
                verified=r.verified_at is not None,
                created_at=r.created_at,
                address=r.address,
                address_note=r.address_note,
                thumb_url=f"/api/files/{before[0].id}/thumb" if before else None,
            )
        )
    return MyRequestsOut(items=items, total=total, page=page, page_size=page_size, counts=counts)


@router.get("/my/{number}", response_model=MyRequestDetail, summary="Карточка моей заявки")
async def my_request(
    number: str, user: User = Depends(require_resident), session: AsyncSession = Depends(get_session)
) -> MyRequestDetail:
    # Чужая заявка — 404, а не 403: не подтверждаем, что такой номер существует
    request = await get_request(session, number, with_photos=True, extra_where=Request.author_id == user.id)
    category = await session.get(Category, request.category_id)
    contractor = await session.get(Contractor, request.contractor_id) if request.contractor_id else None
    assert category is not None
    settings = await load_settings(session)
    before, after = split_photos(list(request.photos))
    return MyRequestDetail(
        number=request.number,
        title=request.title,
        category=category_brief(category),
        status=request.status,  # type: ignore[arg-type]
        created_at=request.created_at,
        verified_at=request.verified_at,
        assigned_at=request.assigned_at,
        first_assigned_at=request.first_assigned_at,
        started_at=request.started_at,
        done_at=request.done_at,
        rejected_at=request.rejected_at,
        reject_reason=request.reject_reason,
        reject_reason_label=reject_label(request),
        reject_comment=request.reject_comment,
        address=request.address,
        address_note=request.address_note,
        comment=request.comment,
        lat=request.lat,
        lon=request.lon,
        contractor_name=contractor.name if contractor else None,
        photos_before=before,
        photos_after=after,
        on_public_map=on_public_map(request, settings, now_utc()),
        notify_in_bot=user.notify_in_bot,
    )


__all__ = ["Photo", "router"]
