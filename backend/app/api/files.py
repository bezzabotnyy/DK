"""Фото заявок отдаются только через API с проверкой прав (SPEC §10, «Файлы»)."""

import uuid

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.core.errors import AppError
from app.db.session import get_session
from app.models import Photo, Request, User
from app.models.enums import Role, Status
from app.services.photos import resolve_path

router = APIRouter(prefix="/files", tags=["files"])


async def _authorized_photo(session: AsyncSession, photo_id: uuid.UUID, user: User) -> Photo:
    photo = await session.get(Photo, photo_id)
    if photo is None:
        raise AppError(404, "not_found", "Фото не найдено")
    request = await session.get(Request, photo.request_id)
    assert request is not None
    allowed = (
        user.role in (Role.manager, Role.admin)
        or (user.role == Role.resident and request.author_id == user.id)
        or (
            user.role == Role.executor
            and user.contractor_id is not None
            and request.contractor_id == user.contractor_id
            # Отклонённую заявку исполнитель больше не ведёт (исполнитель видит её как чужую)
            and request.status != Status.REJECTED
        )
    )
    if not allowed:
        raise AppError(404, "not_found", "Фото не найдено")
    return photo


def _response(rel: str, mime: str) -> FileResponse:
    path = resolve_path(rel)
    if not path.is_file():
        raise AppError(404, "not_found", "Файл не найден")
    return FileResponse(
        path,
        media_type=mime,
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/{photo_id}", summary="Фото в полном размере", response_class=FileResponse)
async def get_file(
    photo_id: uuid.UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> FileResponse:
    photo = await _authorized_photo(session, photo_id, user)
    return _response(photo.path, photo.mime)


@router.get("/{photo_id}/thumb", summary="Миниатюра 480 px", response_class=FileResponse)
async def get_thumb(
    photo_id: uuid.UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> FileResponse:
    photo = await _authorized_photo(session, photo_id, user)
    return _response(photo.thumb_path, "image/jpeg")
