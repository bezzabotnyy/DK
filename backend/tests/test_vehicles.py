"""Уборочная техника: реестр, эмулятор ГЛОНАСС и выдача в АРМ (устав, критерий 2)."""

from collections import Counter
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import Vehicle
from app.services.settings_store import KOSTROMA_BBOX
from app.services.vehicles import DEMO_FLEET, EmulatedVehicleSource
from tests.conftest import Actors


@pytest.fixture
def vehicles_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "vehicles_enabled", True)


async def test_vehicles_disabled_by_flag(client: AsyncClient, actors: Actors) -> None:
    r = await client.get("/api/arm/vehicles", headers=actors.manager.headers)
    assert r.status_code == 200
    assert r.json() == {"enabled": False, "items": []}


async def test_staff_sees_fleet_with_contractors(
    client: AsyncClient, actors: Actors, vehicles_on: None
) -> None:
    for actor in (actors.manager, actors.admin):
        r = await client.get("/api/arm/vehicles", headers=actor.headers)
        assert r.status_code == 200
        body = r.json()
        assert body["enabled"] is True
        items = body["items"]
        assert [i["code"] for i in items] == sorted(code for code, *_ in DEMO_FLEET)
        owners = Counter(i["contractor"]["name"] for i in items)
        assert owners == {"МУП «Дорсервис»": 4, "ООО «СеверДорСтрой»": 3, "ООО «Чистый город»": 3}
        for i in items:
            assert KOSTROMA_BBOX["south"] < i["lat"] < KOSTROMA_BBOX["north"]
            assert KOSTROMA_BBOX["west"] < i["lon"] < KOSTROMA_BBOX["east"]
            assert i["status"] in {"В работе", "Стоит"}
            assert i["kind"]


async def test_fleet_is_hidden_from_residents_and_executors(
    client: AsyncClient, actors: Actors, vehicles_on: None
) -> None:
    assert (await client.get("/api/arm/vehicles")).status_code == 401
    for actor in (actors.resident, actors.executor):
        assert (await client.get("/api/arm/vehicles", headers=actor.headers)).status_code == 403
    # Публичного адреса с техникой больше нет: на карте жителя техники нет (requirements.md).
    assert (await client.get("/api/public/vehicles")).status_code == 404


async def test_inactive_and_silent_vehicles_are_skipped(
    client: AsyncClient, db: AsyncSession, actors: Actors, vehicles_on: None
) -> None:
    rows = (await db.execute(select(Vehicle).order_by(Vehicle.code))).scalars().all()
    rows[0].is_active = False
    db.add(Vehicle(code="ТЕСТ-1", kind="Трактор", tracker_id="NO-SIGNAL"))
    await db.commit()
    r = await client.get("/api/arm/vehicles", headers=actors.manager.headers)
    codes = [i["code"] for i in r.json()["items"]]
    assert rows[0].code not in codes
    assert "ТЕСТ-1" not in codes
    assert len(codes) == len(DEMO_FLEET) - 1


def test_emulator_moves_along_routes() -> None:
    now = datetime(2026, 12, 18, 9, 0, tzinfo=UTC)
    first = EmulatedVehicleSource.positions_at(now)
    later = EmulatedVehicleSource.positions_at(now + timedelta(seconds=10))
    assert [p.tracker_id for p in first] == [f"EMU-{i:02d}" for i in range(1, 11)]
    # Каждая машина из демо-парка получает координаты, и они меняются со временем
    assert {tracker for _, _, tracker, _ in DEMO_FLEET} == {p.tracker_id for p in first}
    assert all((a.lat, a.lon) != (b.lat, b.lon) for a, b in zip(first, later, strict=True))
    # Одинаковое время — одинаковые координаты у всех пользователей
    assert EmulatedVehicleSource.positions_at(now) == first
