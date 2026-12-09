"""Публичные ответы: только проверенные заявки и никаких ПД (SPEC §6, §10)."""

from datetime import timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.request_flow import State
from app.services.timefmt import now_utc
from tests.conftest import Actors, contractor_by_name, get_request_row
from tests.helpers import put_in_state

PII_KEYS = {
    "author",
    "author_id",
    "email",
    "phone",
    "phone_masked",
    "full_name",
    "resident",
    "photos",
    "photos_before",
    "photos_after",
    "thumb_url",
    "url",
    "comment",
    "address_note",
    "verified_by",
    "consent_at",
}


def _walk_keys(value: Any) -> set[str]:
    keys: set[str] = set()
    if isinstance(value, dict):
        for k, v in value.items():
            keys.add(k)
            keys |= _walk_keys(v)
    elif isinstance(value, list):
        for item in value:
            keys |= _walk_keys(item)
    return keys


def _assert_no_pii(payload: Any, text: str) -> None:
    leaked = _walk_keys(payload) & PII_KEYS
    assert not leaked, f"ПД в публичном ответе: {leaked}"
    for secret in ("Иван", "Петров", "900 000-00-41", "ivan@test.local", "Опасно"):
        assert secret not in text


async def test_public_map_shows_only_verified(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    unverified = (await create_request(comment="Опасно"))["number"]
    verified = (await create_request(comment="Опасно"))["number"]
    rejected = (await create_request())["number"]
    in_progress = (await create_request())["number"]
    done_recent = (await create_request())["number"]
    done_old = (await create_request())["number"]
    await put_in_state(db, verified, State.NEW_VERIFIED, dorservis)
    await put_in_state(db, rejected, State.REJECTED, dorservis)
    await put_in_state(db, in_progress, State.IN_PROGRESS, dorservis)
    await put_in_state(db, done_recent, State.DONE, dorservis)
    await put_in_state(db, done_old, State.DONE, dorservis)
    row = await get_request_row(db, done_old)
    row.done_at = now_utc() - timedelta(days=8)
    await db.commit()

    response = await client.get("/api/public/map/requests")
    assert response.status_code == 200
    numbers = {i["number"] for i in response.json()["items"]}
    assert numbers == {verified, in_progress, done_recent}
    assert unverified not in numbers and rejected not in numbers and done_old not in numbers
    _assert_no_pii(response.json(), response.text)
    item = next(i for i in response.json()["items"] if i["number"] == in_progress)
    assert item["contractor_name"] == "МУП «Дорсервис»"

    # Фильтр по категории и bbox
    r = await client.get("/api/public/map/requests?categories=ice")
    assert r.json()["total"] == 0
    r = await client.get("/api/public/map/requests?bbox=40.0,57.0,40.5,57.5")
    assert r.json()["total"] == 0
    r = await client.get("/api/public/map/requests?bbox=40.8,57.7,41.1,57.85")
    assert r.json()["total"] == 3


async def test_nearby_sorted_by_distance(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    near = (await create_request(lat=57.7637, lon=40.9345))["number"]
    far = (await create_request(lat=57.7790, lon=40.9360, address="ул. Ленина, 1"))["number"]
    for number in (near, far):
        await put_in_state(db, number, State.NEW_VERIFIED, dorservis)
    r = await client.get("/api/public/requests/nearby?lat=57.7636&lon=40.9344&limit=10")
    assert r.status_code == 200
    items = r.json()["items"]
    assert [i["number"] for i in items] == [near, far]
    assert items[0]["distance_m"] < items[1]["distance_m"]
    _assert_no_pii(r.json(), r.text)


async def test_status_by_number_for_guest(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    number = (await create_request(comment="Опасно"))["number"]
    r = await client.get(f"/api/public/requests/{number}/status")
    assert r.status_code == 200
    body = r.json()
    assert body["number"] == number
    assert body["status"] == "NEW"
    assert body["status_label"] == "Новая"
    assert body["category"] == "Ямы"
    _assert_no_pii(body, r.text)
    assert (await client.get("/api/public/requests/2026-9999/status")).status_code == 404
    assert (await client.get("/api/public/requests/abc/status")).status_code == 404


async def test_status_by_number_is_rate_limited(client: AsyncClient, actors: Actors, create_request) -> None:
    number = (await create_request())["number"]
    codes = [(await client.get(f"/api/public/requests/{number}/status")).status_code for _ in range(31)]
    assert codes[:30] == [200] * 30
    assert codes[30] == 429


async def test_vehicles_stub(client: AsyncClient, db: AsyncSession) -> None:
    r = await client.get("/api/public/vehicles")
    assert r.json() == {"enabled": False, "items": []}


async def test_public_categories(client: AsyncClient, db: AsyncSession) -> None:
    r = await client.get("/api/public/categories")
    codes = [c["code"] for c in r.json()]
    assert codes == ["pothole", "ice", "snow", "sign", "sidewalk"]
    pothole = r.json()[0]
    assert pothole["short_name"] == "Яма" and pothole["sla_hours"] == 72
