"""Журнал только на добавление (триггер) и номера заявок."""

import asyncio

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.db.session import get_sessionmaker
from app.models import RequestCounter, RequestEvent
from app.services import request_flow
from app.services.photos import process_image
from app.services.timefmt import now_utc, to_msk
from tests.conftest import Actors, category_id, jpeg_bytes


async def test_journal_update_is_forbidden(
    engine: AsyncEngine, db: AsyncSession, actors: Actors, create_request
) -> None:
    await create_request()
    async with engine.connect() as conn:
        with pytest.raises(DBAPIError) as exc:
            await conn.execute(text("UPDATE request_events SET action = 'hacked'"))
        assert "нельзя изменять" in str(exc.value)
        await conn.rollback()


async def test_journal_delete_is_forbidden(
    engine: AsyncEngine, db: AsyncSession, actors: Actors, create_request
) -> None:
    await create_request()
    async with engine.connect() as conn:
        with pytest.raises(DBAPIError):
            await conn.execute(text("DELETE FROM request_events"))
        await conn.rollback()
    async with engine.connect() as conn:
        with pytest.raises(DBAPIError):
            await conn.execute(text("TRUNCATE request_events"))
        await conn.rollback()
    count = (await db.execute(select(RequestEvent))).scalars().all()
    assert len(count) >= 1


async def test_journal_insert_is_allowed(
    engine: AsyncEngine, db: AsyncSession, actors: Actors, create_request
) -> None:
    await create_request()
    before = len((await db.execute(select(RequestEvent))).scalars().all())
    await create_request()
    after = len((await db.execute(select(RequestEvent))).scalars().all())
    assert after > before


async def test_numbers_are_sequential(db: AsyncSession, actors: Actors, create_request) -> None:
    year = to_msk(now_utc()).year
    numbers = [(await create_request())["number"] for _ in range(3)]
    assert numbers == [f"{year}-0001", f"{year}-0002", f"{year}-0003"]


async def test_numbers_unique_under_concurrency(db: AsyncSession, actors: Actors) -> None:
    cat = await category_id(db, "ice")
    processed = process_image(jpeg_bytes())
    maker = get_sessionmaker()

    async def create_one() -> str:
        async with maker() as session:
            author = await session.get(type(actors.resident.user), actors.resident.id)
            assert author is not None
            request = await request_flow.create_request(
                session,
                author,
                request_flow.NewRequestData(
                    category_id=cat,
                    lat=57.76,
                    lon=40.93,
                    address="ул. Горная, 1",
                    address_note=None,
                    comment=None,
                    location_source="gps",
                    pd_consent=True,
                ),
                [processed],
            )
            number = request.number
            await session.commit()
            return number

    # Лимит заявок в сутки не должен мешать тесту на параллельность
    from app.services.settings_store import save_settings

    await save_settings(db, {"max_requests_per_day": 100})
    await db.commit()
    numbers = await asyncio.gather(*[create_one() for _ in range(12)])
    assert len(set(numbers)) == 12
    year = to_msk(now_utc()).year
    assert sorted(numbers) == [f"{year}-{i:04d}" for i in range(1, 13)]


async def test_counter_resets_with_new_year(db: AsyncSession) -> None:
    assert await request_flow.next_number(db, 2026) == "2026-0001"
    assert await request_flow.next_number(db, 2026) == "2026-0002"
    assert await request_flow.next_number(db, 2027) == "2027-0001"
    assert await request_flow.next_number(db, 2026) == "2026-0003"
    await db.commit()
    counters = {c.year: c.last_value for c in (await db.execute(select(RequestCounter))).scalars()}
    assert counters == {2026: 3, 2027: 1}
