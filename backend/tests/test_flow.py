"""Статусная машина: каждый разрешённый и каждый запрещённый переход (SPEC §5)."""

import itertools

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Photo, RequestEvent
from app.models.enums import Status
from app.services.request_flow import TRANSITIONS, Action, State
from tests.conftest import Actors, contractor_by_name, get_request_row, jpeg_bytes
from tests.helpers import full_cycle, put_in_state, upload_after

EXPECTED_TARGET = {
    Action.verify: "NEW",
    Action.reject: "REJECTED",
    Action.assign: "ASSIGNED",
    Action.reassign: "ASSIGNED",
    Action.start: "IN_PROGRESS",
    Action.decline: "NEW",
    Action.complete: "DONE",
}

CASES = list(itertools.product(list(State), list(Action)))


async def _call(
    client: AsyncClient,
    actors: Actors,
    action: Action,
    number: str,
    other_contractor_id: str,
    own_contractor_id: str,
):
    m = actors.manager.headers
    e = actors.executor.headers
    match action:
        case Action.verify:
            return await client.post(f"/api/arm/requests/{number}/verify", headers=m)
        case Action.reject:
            return await client.post(f"/api/arm/requests/{number}/reject", json={"reason": "fake"}, headers=m)
        case Action.assign:
            return await client.post(
                f"/api/arm/requests/{number}/assign", json={"contractor_id": own_contractor_id}, headers=m
            )
        case Action.reassign:
            return await client.post(
                f"/api/arm/requests/{number}/assign", json={"contractor_id": other_contractor_id}, headers=m
            )
        case Action.start:
            return await client.post(f"/api/executor/requests/{number}/start", headers=e)
        case Action.decline:
            return await client.post(
                f"/api/executor/requests/{number}/decline", json={"comment": "Нет техники"}, headers=e
            )
        case Action.complete:
            return await client.post(f"/api/executor/requests/{number}/complete", headers=e)


@pytest.mark.parametrize(("state", "action"), CASES, ids=[f"{s.value}-{a.value}" for s, a in CASES])
async def test_transition_matrix(
    state: State,
    action: Action,
    client: AsyncClient,
    db: AsyncSession,
    actors: Actors,
    create_request,
    sent_emails,
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    sever = await contractor_by_name(db, "СеверДорСтрой")
    number = (await create_request())["number"]
    await put_in_state(db, number, state, dorservis)
    if action == Action.complete and state == State.IN_PROGRESS:
        await upload_after(client, actors, number)

    # Для assign из ASSIGNED/IN_PROGRESS API выполняет reassign, и наоборот — сводим к таблице
    effective = action
    if action == Action.assign and state in (State.ASSIGNED, State.IN_PROGRESS):
        effective = Action.reassign  # тот же исполнитель → отдельная проверка ниже
    if action == Action.reassign and state in (State.NEW_UNVERIFIED, State.NEW_VERIFIED):
        effective = Action.assign

    executor_action = action in (Action.start, Action.decline, Action.complete)
    executor_sees = state in (State.ASSIGNED, State.IN_PROGRESS, State.DONE)
    response = await _call(client, actors, action, number, str(sever.id), str(dorservis.id))

    if executor_action and not executor_sees:
        # Исполнитель не видит заявку без назначения его организации
        assert response.status_code == 404, response.text
        return
    if action == Action.assign and state in (State.ASSIGNED, State.IN_PROGRESS):
        # Переназначение на того же исполнителя запрещено
        assert response.status_code == 409
        assert response.json()["code"] == "same_contractor"
        return

    allowed = state in TRANSITIONS[effective]
    if allowed:
        assert response.status_code == 200, response.text
        row = await get_request_row(db, number)
        assert row.status == EXPECTED_TARGET[effective]
    else:
        assert response.status_code == 409, response.text
        assert response.json()["code"] == "invalid_transition"
        assert response.json()["detail"]


async def test_complete_without_after_photo_is_409(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    await put_in_state(db, number, State.IN_PROGRESS, dorservis)
    response = await client.post(f"/api/executor/requests/{number}/complete", headers=actors.executor.headers)
    assert response.status_code == 409
    assert response.json() == {"detail": "Сначала приложите фото «После»", "code": "after_photo_required"}
    # Фото «До» не считается
    response = await client.post(
        f"/api/executor/requests/{number}/photos",
        data={"kind": "before"},
        files={"photo": ("b.jpg", jpeg_bytes(), "image/jpeg")},
        headers=actors.executor.headers,
    )
    assert response.status_code == 201
    response = await client.post(f"/api/executor/requests/{number}/complete", headers=actors.executor.headers)
    assert response.status_code == 409
    await upload_after(client, actors, number)
    response = await client.post(f"/api/executor/requests/{number}/complete", headers=actors.executor.headers)
    assert response.status_code == 200
    assert response.json()["status"] == "DONE"


async def test_full_cycle_writes_journal(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    await full_cycle(client, actors, number, dorservis)
    row = await get_request_row(db, number)
    assert row.status == Status.DONE
    assert row.first_assigned_at and row.started_at and row.done_at
    actions = [
        e.action
        for e in (
            await db.execute(
                select(RequestEvent).where(RequestEvent.request_id == row.id).order_by(RequestEvent.id)
            )
        ).scalars()
    ]
    assert actions[0] == "created"
    for expected in ("verified", "assigned", "started", "photo_added", "completed"):
        assert expected in actions
    events = (await db.execute(select(RequestEvent).where(RequestEvent.request_id == row.id))).scalars().all()
    by_action = {e.action: e for e in events}
    assert by_action["verified"].actor_id == actors.manager.id
    assert by_action["verified"].actor_kind == "user"
    assert by_action["completed"].from_status == "IN_PROGRESS"
    assert by_action["completed"].to_status == "DONE"


async def test_reassign_resets_seen_and_started(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    sever = await contractor_by_name(db, "СеверДорСтрой")
    number = (await create_request())["number"]
    await put_in_state(db, number, State.IN_PROGRESS, dorservis)
    row = await get_request_row(db, number)
    first_assigned = row.first_assigned_at
    response = await client.post(
        f"/api/arm/requests/{number}/assign",
        json={"contractor_id": str(sever.id)},
        headers=actors.manager.headers,
    )
    assert response.status_code == 200
    row = await get_request_row(db, number)
    assert row.status == Status.ASSIGNED
    assert row.contractor_id == sever.id
    assert row.executor_seen_at is None and row.started_at is None
    assert row.first_assigned_at == first_assigned
    data = response.json()
    assert data["events"][-1]["action"] == "reassigned"
    # Прежний исполнитель больше не видит заявку
    r = await client.get(f"/api/executor/requests/{number}", headers=actors.executor.headers)
    assert r.status_code == 404


async def test_assign_unverified_is_409(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    r = await client.post(
        f"/api/arm/requests/{number}/assign",
        json={"contractor_id": str(dorservis.id)},
        headers=actors.manager.headers,
    )
    assert r.status_code == 409
    assert r.json()["code"] == "invalid_transition"
    assert "после проверки" in r.json()["detail"]


async def test_reject_other_requires_comment(client: AsyncClient, actors: Actors, create_request) -> None:
    number = (await create_request())["number"]
    r = await client.post(
        f"/api/arm/requests/{number}/reject", json={"reason": "other"}, headers=actors.manager.headers
    )
    assert r.status_code == 422
    assert r.json()["code"] == "comment_required"
    r = await client.post(
        f"/api/arm/requests/{number}/reject",
        json={"reason": "other", "comment": "Фото не с места"},
        headers=actors.manager.headers,
    )
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "REJECTED"
    assert body["reject_reason_label"] == "Другое"


async def test_decline_returns_to_verified_new(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request, sent_emails
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    await put_in_state(db, number, State.ASSIGNED, dorservis)
    r = await client.post(
        f"/api/executor/requests/{number}/decline", json={"comment": " "}, headers=actors.executor.headers
    )
    assert r.status_code == 422
    r = await client.post(
        f"/api/executor/requests/{number}/decline",
        json={"comment": "Нет техники"},
        headers=actors.executor.headers,
    )
    assert r.status_code == 200
    row = await get_request_row(db, number)
    assert row.status == Status.NEW
    assert row.verified_at is not None
    assert row.contractor_id is None


async def test_executor_photo_requires_active_request(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    await put_in_state(db, number, State.DONE, dorservis)
    r = await client.post(
        f"/api/executor/requests/{number}/photos",
        data={"kind": "after"},
        files={"photo": ("a.jpg", jpeg_bytes(), "image/jpeg")},
        headers=actors.executor.headers,
    )
    assert r.status_code == 409
    photos = (await db.execute(select(Photo))).scalars().all()
    assert all(p.kind == "before" for p in photos)


async def test_executor_open_marks_seen(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    dorservis = await contractor_by_name(db, "Дорсервис")
    number = (await create_request())["number"]
    await put_in_state(db, number, State.ASSIGNED, dorservis)
    r = await client.get(f"/api/executor/requests/{number}", headers=actors.executor.headers)
    assert r.status_code == 200
    assert r.json()["executor_seen_at"] is not None
    row = await get_request_row(db, number)
    events = (
        (await db.execute(select(RequestEvent.action).where(RequestEvent.request_id == row.id)))
        .scalars()
        .all()
    )
    assert events.count("executor_seen") == 1
    # Повторное открытие не пишет новое событие
    await client.get(f"/api/executor/requests/{number}", headers=actors.executor.headers)
    events = (
        (await db.execute(select(RequestEvent.action).where(RequestEvent.request_id == row.id)))
        .scalars()
        .all()
    )
    assert events.count("executor_seen") == 1
