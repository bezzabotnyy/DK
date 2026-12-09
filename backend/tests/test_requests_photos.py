"""Создание заявки, лимиты, фото (тип, EXIF, размер)."""

import io
from pathlib import Path

from httpx import AsyncClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import Photo
from app.services.settings_store import save_settings
from tests.conftest import Actors, category_id, get_request_row, jpeg_bytes


async def test_create_request_happy_path(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    created = await create_request(photos=2, comment="Опасно", address_note="у остановки")
    assert created["status"] == "NEW"
    row = await get_request_row(db, created["number"])
    assert row.title == "Яма на дороге"
    assert row.comment == "Опасно" and row.address_note == "у остановки"
    assert row.consent_at is not None and row.verified_at is None
    photos = (await db.execute(select(Photo).where(Photo.request_id == row.id))).scalars().all()
    assert len(photos) == 2 and {p.kind for p in photos} == {"before"}

    detail = (
        await client.get(f"/api/requests/my/{created['number']}", headers=actors.resident.headers)
    ).json()
    assert len(detail["photos_before"]) == 2 and detail["photos_after"] == []
    assert detail["on_public_map"] is False
    listing = (await client.get("/api/requests/my?status=new", headers=actors.resident.headers)).json()
    assert listing["counts"] == {"all": 1, "new": 1, "in_progress": 0, "done": 0, "rejected": 0}
    assert listing["items"][0]["thumb_url"].endswith("/thumb")


async def test_create_requires_photo_consent_coordinates(
    client: AsyncClient, db: AsyncSession, actors: Actors
) -> None:
    base = {
        "category_id": str(await category_id(db, "ice")),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная, 1",
        "location_source": "gps",
        "pd_consent": "true",
    }
    files = [("photos", ("a.jpg", jpeg_bytes(), "image/jpeg"))]
    h = actors.resident.headers
    r = await client.post("/api/requests", data=base, headers=h)  # без фото
    assert r.status_code == 422
    r = await client.post("/api/requests", data={**base, "pd_consent": "false"}, files=files, headers=h)
    assert r.status_code == 422 and r.json()["code"] == "consent_required"
    no_coords = {k: v for k, v in base.items() if k not in ("lat", "lon")}
    r = await client.post("/api/requests", data=no_coords, files=files, headers=h)
    assert r.status_code == 422 and r.json()["code"] == "validation_error"
    r = await client.post("/api/requests", data={**base, "comment": "x" * 1001}, files=files, headers=h)
    assert r.status_code == 422
    six = [("photos", (f"{i}.jpg", jpeg_bytes(), "image/jpeg")) for i in range(6)]
    r = await client.post("/api/requests", data=base, files=six, headers=h)
    assert r.status_code == 422 and r.json()["code"] == "too_many_photos"


async def test_daily_limit_429(db: AsyncSession, actors: Actors, create_request) -> None:
    await save_settings(db, {"max_requests_per_day": 2})
    await db.commit()
    await create_request()
    await create_request()
    r = await create_request(expect=429)
    assert r["code"] == "daily_limit"
    # Лимит — на одного жителя
    await create_request(actors.resident2)


async def test_out_of_city_is_accepted_and_flagged(
    client: AsyncClient, actors: Actors, create_request
) -> None:
    number = (await create_request(lat=55.75, lon=37.61, address="Москва"))["number"]
    detail = (await client.get(f"/api/arm/requests/{number}", headers=actors.manager.headers)).json()
    assert detail["in_city"] is False


async def test_wrong_file_type_is_422(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    data = {
        "category_id": str(await category_id(db, "ice")),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная, 1",
        "location_source": "gps",
        "pd_consent": "true",
    }
    fake = [("photos", ("photo.jpg", b"<html>not an image</html>", "image/jpeg"))]
    r = await client.post("/api/requests", data=data, files=fake, headers=actors.resident.headers)
    assert r.status_code == 422
    assert r.json()["code"] == "unsupported_image"
    gif = io.BytesIO()
    Image.new("RGB", (10, 10)).save(gif, format="GIF")
    r = await client.post(
        "/api/requests",
        data=data,
        files=[("photos", ("a.gif", gif.getvalue(), "image/gif"))],
        headers=actors.resident.headers,
    )
    assert r.status_code == 422 and r.json()["code"] == "unsupported_image"


async def test_exif_removed_and_resized(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    exif = Image.Exif()
    exif[0x010F] = "PhoneMaker"  # Make
    exif[0x8825] = {1: "N", 2: (57.0, 46.0, 3.0), 3: "E", 4: (40.0, 55.0, 35.0)}  # GPSInfo
    raw = jpeg_bytes(size=(4000, 3000), exif=exif.tobytes())
    with Image.open(io.BytesIO(raw)) as original:
        assert original.getexif()  # во входном файле EXIF есть
    data = {
        "category_id": str(await category_id(db, "ice")),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная, 1",
        "location_source": "gps",
        "pd_consent": "true",
    }
    r = await client.post(
        "/api/requests",
        data=data,
        files=[("photos", ("a.jpg", raw, "image/jpeg"))],
        headers=actors.resident.headers,
    )
    assert r.status_code == 201, r.text
    photo = (await db.execute(select(Photo))).scalars().one()
    stored = Path(get_settings().upload_dir) / photo.path
    with Image.open(stored) as img:
        assert not img.getexif()
        assert "exif" not in img.info
        assert max(img.size) == 2560
    with Image.open(Path(get_settings().upload_dir) / photo.thumb_path) as thumb:
        assert max(thumb.size) == 480
    # Имя файла случайное, не исходное
    assert "a.jpg" not in photo.path


async def test_png_with_alpha_accepted(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    png = io.BytesIO()
    Image.new("RGBA", (300, 200), (10, 20, 30, 128)).save(png, format="PNG")
    data = {
        "category_id": str(await category_id(db, "snow")),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная, 1",
        "location_source": "map",
        "pd_consent": "true",
    }
    r = await client.post(
        "/api/requests",
        data=data,
        files=[("photos", ("a.png", png.getvalue(), "image/png"))],
        headers=actors.resident.headers,
    )
    assert r.status_code == 201


async def test_too_large_file_is_422(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    data = {
        "category_id": str(await category_id(db, "snow")),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная, 1",
        "location_source": "map",
        "pd_consent": "true",
    }
    big = b"\xff\xd8\xff" + b"0" * (10 * 1024 * 1024 + 10)
    r = await client.post(
        "/api/requests",
        data=data,
        files=[("photos", ("a.jpg", big, "image/jpeg"))],
        headers=actors.resident.headers,
    )
    assert r.status_code == 422 and r.json()["code"] == "file_too_large"
