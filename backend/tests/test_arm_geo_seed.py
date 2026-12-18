"""Реестр АРМ (фильтры, «Ждёт», «не открыта»), телефон под маской, геокодер с фолбэком, seed."""

from datetime import timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import mask_phone
from app.core.config import get_settings
from app.models import Request, RequestEvent, User
from app.seed import seed_demo
from app.services import geo
from app.services.request_flow import State
from app.services.timefmt import format_wait, now_utc, to_msk
from tests.conftest import Actors, category_id, contractor_by_name, get_request_row
from tests.helpers import put_in_state


def test_mask_and_wait_format() -> None:
    assert mask_phone("+7 900 000-00-41") == "+7 9•• •••-••-41"
    assert mask_phone(None) is None
    assert format_wait(12) == "12 мин"
    assert format_wait(83) == "1 ч 23 мин"
    assert format_wait(120) == "2 ч"


async def test_registry_counts_filters_waiting(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    fresh = (await create_request())["number"]
    old = (await create_request(category="ice"))["number"]
    row = await get_request_row(db, old)
    row.created_at = now_utc() - timedelta(minutes=83)
    await db.commit()
    assigned = (await create_request())["number"]
    await put_in_state(db, assigned, State.ASSIGNED, dorservis)
    row = await get_request_row(db, assigned)
    row.assigned_at = now_utc() - timedelta(minutes=90)  # исполнитель не открыл больше часа
    await db.commit()

    h = actors.manager.headers
    data = (await client.get("/api/arm/requests", headers=h)).json()
    assert data["counts"]["all"] == 3
    assert data["counts"]["new"] == 2 and data["counts"]["assigned"] == 1
    assert data["counts"]["unverified"] == 2 and data["counts"]["unseen"] == 1
    items = {i["number"]: i for i in data["items"]}
    assert items[fresh]["waiting_overdue"] is False
    assert items[old]["waiting_label"] == "1 ч 23 мин" and items[old]["waiting_overdue"] is True
    assert items[assigned]["waiting_label"] is None and items[assigned]["unseen_by_executor"] is True
    assert items[fresh]["suggested_contractor"]["name"] == "ООО «Чистый город»"

    only_unseen = (await client.get("/api/arm/requests", params={"unseen": "true"}, headers=h)).json()
    assert [i["number"] for i in only_unseen["items"]] == [assigned]
    by_status = (await client.get("/api/arm/requests", params={"status": "new"}, headers=h)).json()
    assert {i["number"] for i in by_status["items"]} == {fresh, old}
    by_cat = (
        await client.get(
            "/api/arm/requests", params={"category_id": str(await category_id(db, "ice"))}, headers=h
        )
    ).json()
    assert [i["number"] for i in by_cat["items"]] == [old]
    by_number = (await client.get("/api/arm/requests", params={"number": fresh[-4:]}, headers=h)).json()
    assert [i["number"] for i in by_number["items"]] == [fresh]
    by_contr = (
        await client.get("/api/arm/requests", params={"contractor_id": str(dorservis.id)}, headers=h)
    ).json()
    assert [i["number"] for i in by_contr["items"]] == [assigned]
    today = (await client.get("/api/arm/requests", params={"period": "today"}, headers=h)).json()
    assert today["total"] >= 2
    badge = (await client.get("/api/arm/badge", headers=h)).json()
    assert badge == {"unverified": 2}

    arm_map = (await client.get("/api/arm/map/requests", headers=h)).json()
    assert arm_map["total"] == 3 and {i["verified"] for i in arm_map["items"]} == {True, False}


async def test_reveal_phone_logs_pii_view(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    number = (await create_request())["number"]
    detail = (await client.get(f"/api/arm/requests/{number}", headers=actors.manager.headers)).json()
    registered_at = detail["resident"].pop("registered_at")
    assert detail["resident"] == {
        "full_name": "Иван Петров",
        "phone_masked": "+7 9•• •••-••-41",
        "has_phone": True,
    }
    # Дата регистрации жителя помогает отличить свежий аккаунт-спамер от постоянного жителя
    assert registered_at == actors.resident.user.created_at.isoformat().replace("+00:00", "Z")
    assert "phone" not in detail["resident"]
    r = await client.post(f"/api/arm/requests/{number}/reveal-phone", headers=actors.manager.headers)
    assert r.json() == {"phone": "+7 900 000-00-41"}
    row = await get_request_row(db, number)
    events = (
        (
            await db.execute(
                select(RequestEvent).where(
                    RequestEvent.request_id == row.id, RequestEvent.action == "pii_viewed"
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(events) == 1 and events[0].actor_id == actors.manager.id


async def test_patch_category_and_title(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    number = (await create_request())["number"]
    ice = await category_id(db, "ice")
    r = await client.patch(
        f"/api/arm/requests/{number}", json={"category_id": str(ice)}, headers=actors.manager.headers
    )
    assert r.status_code == 200
    assert r.json()["category"]["code"] == "ice"
    assert r.json()["title"] == "Гололёд"  # название по умолчанию сменилось вместе с категорией
    r = await client.patch(
        f"/api/arm/requests/{number}", json={"title": "Наледь у подъезда"}, headers=actors.manager.headers
    )
    assert r.json()["title"] == "Наледь у подъезда"
    actions = [e["action"] for e in r.json()["events"]]
    assert "category_changed" in actions and "title_changed" in actions


class _FakeNominatim:
    def __init__(self, payload: Any = None, error: Exception | None = None):
        self.payload = payload
        self.error = error
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def get(self, path: str, params: dict[str, Any]) -> Any:
        self.calls.append((path, params))
        if self.error:
            raise self.error
        return self.payload


async def test_geo_reverse_uses_nominatim(
    client: AsyncClient, db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "nominatim_enabled", True)
    fake = _FakeNominatim({"address": {"road": "Советская улица", "house_number": "45"}})
    monkeypatch.setattr(geo, "nominatim", fake)
    r = await client.get("/api/geo/reverse", params={"lat": 57.7608, "lon": 40.9564})
    body = r.json()
    assert body["label"] == "ул. Советская, 45"
    assert body["source"] == "nominatim" and body["in_city"] is True
    assert fake.calls[0][0] == "/reverse"


async def test_geo_falls_back_offline(
    client: AsyncClient, db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "nominatim_enabled", True)
    monkeypatch.setattr(geo, "nominatim", _FakeNominatim(error=TimeoutError()))
    r = await client.get("/api/geo/reverse", params={"lat": 57.76085, "lon": 40.9563})
    assert r.json()["label"] == "ул. Советская" and r.json()["source"] == "offline"
    r = await client.get("/api/geo/search", params={"q": "Никитская 66"})
    items = r.json()["items"]
    assert items[0]["label"] == "ул. Никитская, 66" and items[0]["source"] == "offline"
    r = await client.get("/api/geo/search", params={"q": "проспект Мира"})
    assert r.json()["items"][0]["label"] == "проспект Мира"


async def test_reverse_offline_reference_points_and_far_location(
    client: AsyncClient, db: AsyncSession
) -> None:
    from app.seed import STREETS

    names = {"ул. Свердлова", "ул. Горная", "ул. Советская", "ул. Никитская", "ул. Ленина"}
    for name, _, lat, lon in STREETS:
        if name in names:
            response = await client.get("/api/geo/reverse", params={"lat": lat, "lon": lon})
            data = response.json()
            assert data["approximate"] and data["road"] == name
            assert (data["lat"], data["lon"]) == (lat, lon)
            names.remove(name)
    assert not names
    far = await client.get("/api/geo/reverse", params={"lat": 0, "lon": 0})
    assert far.json()["road"] is None and far.json()["approximate"]


async def test_geo_search_nominatim_viewbox(
    client: AsyncClient, db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "nominatim_enabled", True)
    fake = _FakeNominatim(
        [
            {
                "lat": "57.774",
                "lon": "40.94",
                "display_name": "проспект Мира, 12, Кострома",
                "address": {"road": "проспект Мира", "house_number": "12"},
            }
        ]
    )
    monkeypatch.setattr(geo, "nominatim", fake)
    r = await client.get("/api/geo/search", params={"q": "Мира 12"})
    assert r.json()["items"][0]["label"] == "проспект Мира, 12"
    params = fake.calls[0][1]
    assert params["bounded"] == 1 and "Кострома" in params["q"] and params["viewbox"]


async def test_seed_demo_matches_mockups(db: AsyncSession) -> None:
    await seed_demo(db)
    await db.commit()
    year = to_msk(now_utc()).year
    total = await db.scalar(select(func.count()).select_from(Request))
    assert total == 51
    rows = {r.number: r for r in (await db.execute(select(Request))).scalars()}
    expect = {
        "0152": "NEW",
        "0151": "NEW",
        "0150": "NEW",
        "0147": "IN_PROGRESS",
        "0139": "IN_PROGRESS",
        "0136": "ASSIGNED",
        "0128": "DONE",
        "0126": "REJECTED",
        "0122": "DONE",
        "0098": "ASSIGNED",
        "0071": "REJECTED",
    }
    for suffix, status in expect.items():
        assert rows[f"{year}-{suffix}"].status == status
    assert rows[f"{year}-0151"].verified_at is None
    assert rows[f"{year}-0151"].suggested_contractor_id == (await contractor_by_name(db, "Чистый город")).id
    ivan = (await db.execute(select(User).where(User.email == "resident@dk.local"))).scalar_one()
    own = {n[-4:] for n, r in rows.items() if r.author_id == ivan.id}
    assert own == {"0147", "0151", "0122", "0098", "0071"}
    # Демо-житель без согласия на ПД — для шага согласия в чат-боте; заявок у него нет
    elena = (await db.execute(select(User).where(User.email == "resident4@dk.local"))).scalar_one()
    assert elena.pd_consent_at is None and elena.pd_policy_version is None
    assert not any(r.author_id == elena.id for r in rows.values())
    # Повторный запуск ничего не дублирует
    users_before = await db.scalar(select(func.count()).select_from(User))
    await seed_demo(db)
    assert await db.scalar(select(func.count()).select_from(Request)) == 51
    assert await db.scalar(select(func.count()).select_from(User)) == users_before
