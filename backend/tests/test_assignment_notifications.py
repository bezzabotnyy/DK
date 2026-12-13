"""Подбор исполнителя по закреплению улиц, автоназначение и уведомления (SPEC §5, §7)."""

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Notification, RequestEvent, StreetAssignment
from app.models.enums import Role
from app.services.assignment import match_street_by_name, normalize_street, street_core
from app.services.request_flow import State
from tests.conftest import Actors, category_id, contractor_by_name, get_request_row, make_user, street
from tests.helpers import put_in_state, upload_after


def test_street_normalization() -> None:
    assert normalize_street("ул. Советская") == normalize_street("Советская улица")
    assert normalize_street("проспект Мира") == normalize_street("пр-т Мира")
    assert street_core("Кинешемское шоссе") == "кинешемское"
    assert normalize_street("ул. Никитская") != normalize_street("ул. Советская")


async def test_match_by_alias_and_core(db: AsyncSession) -> None:
    from app.models import Street

    streets = (await db.execute(select(Street))).scalars().all()
    assert match_street_by_name(streets, "Советская улица").name == "ул. Советская"  # type: ignore[union-attr]
    assert match_street_by_name(streets, "Кинешемское шоссе").name == "ул. Кинешемское шоссе"  # type: ignore[union-attr]
    assert match_street_by_name(streets, "улица Несуществующая") is None


async def test_suggestion_by_street_and_category(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    nikitskaya = await street(db, "ул. Никитская")
    # Никитская: снег → «Чистый город», остальное → «Дорсервис»
    snow = (
        await create_request(
            category="snow", address="ул. Никитская, 66", lat=nikitskaya.lat, lon=nikitskaya.lon
        )
    )["number"]
    pothole = (
        await create_request(
            category="pothole", address="ул. Никитская, 10", lat=nikitskaya.lat, lon=nikitskaya.lon
        )
    )["number"]
    snow_row = await get_request_row(db, snow)
    pothole_row = await get_request_row(db, pothole)
    assert snow_row.street_id == nikitskaya.id
    assert snow_row.suggested_contractor_id == (await contractor_by_name(db, "Чистый город")).id
    assert pothole_row.suggested_contractor_id == (await contractor_by_name(db, "Дорсервис")).id
    events = (
        (await db.execute(select(RequestEvent).where(RequestEvent.request_id == snow_row.id))).scalars().all()
    )
    suggested = [e for e in events if e.action == "contractor_suggested"]
    assert suggested and suggested[0].actor_kind == "system"

    detail = (await client.get(f"/api/arm/requests/{snow}", headers=actors.manager.headers)).json()
    assert detail["suggestion"]["contractor"]["name"] == "ООО «Чистый город»"
    assert detail["suggestion"]["street_name"] == "ул. Никитская"
    assert detail["suggestion"]["by_category"] is True
    assert detail["suggestion"]["load"] == 0
    assert detail["contractor"] is None


async def test_unmatched_address_is_not_assigned_by_centroid(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    gornaya = await street(db, "ул. Горная")
    # Адрес без известной улицы, но точка в 100 м от центроида ул. Горной
    number = (await create_request(address="двор за магазином", lat=gornaya.lat + 0.0009, lon=gornaya.lon))[
        "number"
    ]
    row = await get_request_row(db, number)
    assert row.street_id is None and row.suggested_contractor_id is None
    lenina = await street(db, "ул. Ленина")
    for address in ("неизвестный двор", "ул. Горная"):
        number = (await create_request(address=address, lat=lenina.lat, lon=lenina.lon))["number"]
        response = await client.post(f"/api/arm/requests/{number}/verify", headers=actors.manager.headers)
        assert response.status_code == 200 and response.json()["contractor"] is None
        row = await get_request_row(db, number)
        assert row.street_id == (gornaya.id if address == gornaya.name else None)
    # Дальше 300 м — улица не определяется
    number = (await create_request(address="пустырь", lat=gornaya.lat + 0.01, lon=gornaya.lon + 0.03))[
        "number"
    ]
    row = await get_request_row(db, number)
    assert row.street_id is None and row.suggested_contractor_id is None


async def test_auto_assign_on_verify(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    lenina = await street(db, "ул. Ленина")  # закреплена за «СеверДорСтрой» с auto_assign
    number = (
        await create_request(address="ул. Ленина, 88", lat=lenina.lat, lon=lenina.lon, category="snow")
    )["number"]
    r = await client.post(f"/api/arm/requests/{number}/verify", headers=actors.manager.headers)
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ASSIGNED"
    assert body["contractor"]["name"] == "ООО «СеверДорСтрой»"
    auto = [e for e in body["events"] if e["action"] == "auto_assigned"]
    assert auto and auto[0]["actor_kind"] == "system" and auto[0]["actor_name"] is None
    row = await get_request_row(db, number)
    assert row.first_assigned_at is not None
    # Исполнитель организации получил уведомление и письмо
    notes = (
        (await db.execute(select(Notification).where(Notification.user_id == actors.executor2.id)))
        .scalars()
        .all()
    )
    assert [n.kind for n in notes] == ["request_assigned"]
    assert number in notes[0].title and "ул. Ленина, 88" in notes[0].body
    assert notes[0].link == f"/executor/{number}"
    recipients = {m.to for m in sent_emails}
    assert "severdorstroy@dk.local" in recipients
    assert actors.executor2.user.email in recipients


async def test_no_auto_assign_without_flag(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    number = (await create_request())["number"]  # ул. Горная, без auto_assign
    r = await client.post(f"/api/arm/requests/{number}/verify", headers=actors.manager.headers)
    assert r.json()["status"] == "NEW" and r.json()["verified"] is True
    assert r.json()["suggestion"]["contractor"]["name"] == "ООО «Чистый город»"


async def test_contractor_load_counts_assigned_and_in_progress(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    for state in (State.ASSIGNED, State.IN_PROGRESS, State.DONE):
        number = (await create_request())["number"]
        await put_in_state(db, number, state, dorservis)
    r = await client.get("/api/arm/contractors", headers=actors.manager.headers)
    by_name = {c["name"]: c for c in r.json()["items"]}
    assert by_name["МУП «Дорсервис»"]["load"] == 2
    assert by_name["ООО «Чистый город»"]["load"] == 0


async def _resident_notes(db: AsyncSession, actors: Actors) -> list[Notification]:
    return list(
        (
            await db.execute(
                select(Notification)
                .where(Notification.user_id == actors.resident.id)
                .order_by(Notification.created_at)
            )
        ).scalars()
    )


async def test_notifications_on_each_transition(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    notes = await _resident_notes(db, actors)
    assert len(notes) == 1 and notes[0].title == f"Заявка принята № {number}" and notes[0].status == "NEW"
    staff_notes = (
        (
            await db.execute(
                select(Notification).where(Notification.user_id.in_([actors.manager.id, actors.admin.id]))
            )
        )
        .scalars()
        .all()
    )
    assert {n.kind for n in staff_notes} == {"new_request"} and len(staff_notes) == 2

    m = actors.manager.headers
    await client.post(f"/api/arm/requests/{number}/verify", headers=m)
    await client.post(
        f"/api/arm/requests/{number}/assign", json={"contractor_id": str(dorservis.id)}, headers=m
    )
    await client.post(f"/api/executor/requests/{number}/start", headers=actors.executor.headers)
    await upload_after(client, actors, number)
    await client.post(f"/api/executor/requests/{number}/complete", headers=actors.executor.headers)
    notes = await _resident_notes(db, actors)
    assert [n.status for n in notes] == ["NEW", "NEW", "ASSIGNED", "IN_PROGRESS", "DONE"]
    assert "проверена" in notes[1].body
    assert notes[2].body == "Исполнитель: МУП «Дорсервис»"
    assert "Бригада выехала" in notes[3].body
    assert all(number in n.title for n in notes)
    assert all(n.link == f"/cabinet/{number}" for n in notes)
    # Исполнители организации: уведомление о назначении; другие исполнители — ничего
    ex = (
        (await db.execute(select(Notification).where(Notification.user_id == actors.executor.id)))
        .scalars()
        .all()
    )
    ex2 = (
        (await db.execute(select(Notification).where(Notification.user_id == actors.executor2.id)))
        .scalars()
        .all()
    )
    assert [n.kind for n in ex] == ["request_assigned"] and ex2 == []
    assert "dorservis@dk.local" in {e.to for e in sent_emails}


async def test_reject_notifies_resident_with_reason(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    number = (await create_request())["number"]
    await client.post(
        f"/api/arm/requests/{number}/reject", json={"reason": "out_of_city"}, headers=actors.manager.headers
    )
    notes = await _resident_notes(db, actors)
    assert notes[-1].status == "REJECTED"
    assert "Не в границах города" in notes[-1].body


async def test_decline_notifies_managers(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    await put_in_state(db, number, State.ASSIGNED, dorservis)
    await client.post(
        f"/api/executor/requests/{number}/decline",
        json={"comment": "Нет техники"},
        headers=actors.executor.headers,
    )
    notes = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.user_id == actors.manager.id, Notification.kind == "executor_declined"
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(notes) == 1
    assert number in notes[0].title and "Нет техники" in notes[0].body


async def test_notify_in_bot_off_suppresses_resident_messages(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    quiet = await make_user(db, Role.resident, notify_in_bot=False)
    number = (await create_request(quiet))["number"]
    await client.post(f"/api/arm/requests/{number}/verify", headers=actors.manager.headers)
    notes = (await db.execute(select(Notification).where(Notification.user_id == quiet.id))).scalars().all()
    assert notes == []
    # История статусов в карточке при этом есть
    detail = (await client.get(f"/api/requests/my/{number}", headers=quiet.headers)).json()
    assert detail["verified_at"] is not None


async def test_notifications_api(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    number = (await create_request())["number"]
    h = actors.resident.headers
    r = await client.get("/api/notifications", headers=h)
    assert r.json()["unread"] == 1
    assert r.json()["items"][0]["request_number"] == number
    since = r.json()["items"][0]["created_at"]
    await client.post(f"/api/arm/requests/{number}/verify", headers=actors.manager.headers)
    r = await client.get("/api/notifications", params={"since": since}, headers=h)
    assert len(r.json()["items"]) == 1
    assert (await client.get("/api/notifications/unread-count", headers=h)).json() == {"unread": 2}
    await client.post("/api/notifications/read", json={"all": True}, headers=h)
    assert (await client.get("/api/notifications/unread-count", headers=h)).json() == {"unread": 0}


async def test_street_assignments_crud(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    m = actors.manager.headers
    gornaya = await street(db, "ул. Горная")
    ice = await category_id(db, "ice")
    dorservis = await contractor_by_name(db, "Дорсервис")
    r = await client.post(
        "/api/arm/street-assignments",
        json={
            "street_id": str(gornaya.id),
            "category_id": str(ice),
            "contractor_id": str(dorservis.id),
            "auto_assign": True,
        },
        headers=m,
    )
    assert r.status_code == 201, r.text
    created = r.json()
    dup = await client.post(
        "/api/arm/street-assignments",
        json={"street_id": str(gornaya.id), "category_id": str(ice), "contractor_id": str(dorservis.id)},
        headers=m,
    )
    assert dup.status_code == 409
    dup_all = await client.post(
        "/api/arm/street-assignments",
        json={"street_id": str(gornaya.id), "contractor_id": str(dorservis.id)},
        headers=m,
    )
    assert dup_all.status_code == 409  # «все категории» для Горной уже есть
    r = await client.patch(
        f"/api/arm/street-assignments/{created['id']}", json={"auto_assign": False}, headers=m
    )
    assert r.json()["auto_assign"] is False
    assert (await client.delete(f"/api/arm/street-assignments/{created['id']}", headers=m)).status_code == 200
    assert await db.get(StreetAssignment, created["id"]) is None
