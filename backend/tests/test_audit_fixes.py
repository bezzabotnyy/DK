"""Регрессии второго аудита: экспорт, повторная доставка, фото, сессии, отклонённые заявки."""

import asyncio
import io
import struct
import time
import uuid
import zlib

import pytest
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import hash_password as real_hash_password
from app.services.exports import registry_xlsx
from app.services.photos import process_image
from tests.conftest import PASSWORD, Actors, CreateFn, category_id


def _png_with_size(width: int, height: int) -> bytes:
    """PNG с заголовком IHDR: размеры известны, пикселей нет — так проверяется лимит до декодирования."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IEND", b"")


def test_export_removes_control_characters_instead_of_crashing() -> None:
    content = registry_xlsx([["ул. Горная\x01, 5", 17]], ["Адрес", "Количество"], "Проверка")
    sheet = load_workbook(io.BytesIO(content)).active
    assert sheet["A4"].value == "ул. Горная, 5"
    assert sheet["A4"].data_type == "s"
    assert sheet["B4"].value == 17


def test_huge_photo_is_rejected_before_decoding() -> None:
    # 9000 × 6000 = 54 Мп: PIL на таком размере сам выдаёт только предупреждение
    with pytest.raises(AppError) as exc:
        process_image(_png_with_size(9000, 6000))
    assert exc.value.status_code == 422
    assert exc.value.code == "unsupported_image"


async def test_no_photos_returns_photo_required(
    client: AsyncClient, db: AsyncSession, actors: Actors
) -> None:
    data = {
        "category_id": str(await category_id(db, "ice")),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная, 1",
        "location_source": "gps",
        "pd_consent": "true",
    }
    response = await client.post("/api/requests", data=data, headers=actors.resident.headers)
    assert response.status_code == 422
    assert response.json()["code"] == "photo_required"


async def test_repeated_delivery_reports_current_status(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request: CreateFn
) -> None:
    key = str(uuid.uuid4())
    first = await create_request(submission_id=key)
    number = first["number"]
    h_manager = actors.manager.headers

    assert (await client.post(f"/api/arm/requests/{number}/verify", headers=h_manager)).status_code == 200
    assigned = await client.post(
        f"/api/arm/requests/{number}/assign",
        json={"contractor_id": str(actors.executor.user.contractor_id)},
        headers=h_manager,
    )
    assert assigned.status_code == 200, assigned.text

    # Потерянный ответ и повторная отправка того же черновика: номер тот же, статус — реальный
    repeat = await create_request(submission_id=key)
    assert repeat["number"] == number
    assert repeat["status"] == "ASSIGNED"


async def test_change_password_revokes_other_sessions(
    client: AsyncClient, app, actors: Actors
) -> None:
    cookie_name = get_settings().refresh_cookie_name
    email = actors.resident.user.email

    first = await client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert first.status_code == 200, first.text
    other_cookie = first.cookies[cookie_name]

    second = await client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert second.status_code == 200, second.text
    current_cookie = second.cookies[cookie_name]
    current_token = second.json()["access_token"]

    changed = await client.post(
        "/api/auth/change-password",
        json={"current_password": PASSWORD, "new_password": "brand-new-pass-1"},
        headers={"Authorization": f"Bearer {current_token}"},
    )
    assert changed.status_code == 200, changed.text

    async def refresh(cookie: str):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as fresh:
            return await fresh.post("/api/auth/refresh", headers={"Cookie": f"{cookie_name}={cookie}"})

    # Чужая (украденная) сессия отзывается, своя продолжает работать
    assert (await refresh(other_cookie)).status_code == 401
    assert (await refresh(current_cookie)).status_code == 200


async def test_simultaneous_registration_returns_conflict(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    body = {
        "email": "race@test.local",
        "password": "secret-pass-123",
        "full_name": "Гонка Запросов",
        "pd_consent": True,
    }

    def slow_hash(password: str) -> str:
        # Расширяем окно между проверкой уникальности и INSERT — иначе гонка не воспроизводится
        time.sleep(0.3)
        return real_hash_password(password)

    monkeypatch.setattr("app.api.auth.hash_password", slow_hash)

    replies = await asyncio.gather(
        client.post("/api/auth/register", json=body),
        client.post("/api/auth/register", json=body),
    )
    assert sorted(r.status_code for r in replies) == [201, 409]
    conflict = next(r for r in replies if r.status_code == 409)
    assert conflict.json()["code"] == "email_taken"


async def test_rejected_request_hidden_from_executor(
    client: AsyncClient, actors: Actors, create_request: CreateFn
) -> None:
    number = (await create_request())["number"]
    h_manager, h_executor = actors.manager.headers, actors.executor.headers

    assert (await client.post(f"/api/arm/requests/{number}/verify", headers=h_manager)).status_code == 200
    assigned = await client.post(
        f"/api/arm/requests/{number}/assign",
        json={"contractor_id": str(actors.executor.user.contractor_id)},
        headers=h_manager,
    )
    assert assigned.status_code == 200, assigned.text

    detail = (await client.get(f"/api/executor/requests/{number}", headers=h_executor)).json()
    photo_id = detail["photos_before"][0]["id"]
    assert (await client.get(f"/api/files/{photo_id}", headers=h_executor)).status_code == 200

    rejected = await client.post(
        f"/api/arm/requests/{number}/reject", json={"reason": "duplicate"}, headers=h_manager
    )
    assert rejected.status_code == 200, rejected.text

    # Отклонённую заявку исполнитель больше не ведёт: contractor_id остался только для истории
    assert (await client.get(f"/api/executor/requests/{number}", headers=h_executor)).status_code == 404
    assert (await client.get(f"/api/files/{photo_id}", headers=h_executor)).status_code == 404
