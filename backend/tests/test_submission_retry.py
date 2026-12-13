"""Повтор одной отправки после потери ответа и обычные независимые обращения."""

import asyncio
import uuid

from httpx import AsyncClient

from tests.conftest import Actors, CreateFn, category_id, jpeg_bytes


async def test_retry_after_lost_response(
    client: AsyncClient, actors: Actors, create_request: CreateFn
) -> None:
    key = str(uuid.uuid4())
    first = await create_request(submission_id=key)
    repeat = await create_request(submission_id=key)
    assert first["number"] == repeat["number"]
    own = await client.get("/api/requests/my", headers=actors.resident.headers)
    assert own.json()["total"] == 1
    other = await create_request(actor=actors.resident2, submission_id=key)
    fresh = await create_request(submission_id=str(uuid.uuid4()))
    assert len({first["number"], other["number"], fresh["number"]}) == 3


async def test_simultaneous_delivery_of_same_draft(client: AsyncClient, actors: Actors, db) -> None:
    data = {
        "category_id": str(await category_id(db, "pothole")),
        "submission_id": str(uuid.uuid4()),
        "lat": "57.76",
        "lon": "40.93",
        "address": "ул. Горная",
        "location_source": "map",
        "pd_consent": "true",
    }

    async def send():
        return await client.post(
            "/api/requests",
            data=data,
            files={"photos": ("before.jpg", jpeg_bytes(), "image/jpeg")},
            headers=actors.resident.headers,
        )

    replies = await asyncio.gather(send(), send())
    assert [r.status_code for r in replies] == [201, 201]
    assert len({r.json()["number"] for r in replies}) == 1
