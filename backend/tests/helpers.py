from datetime import timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Contractor
from app.models.enums import Status
from app.services.request_flow import State
from app.services.timefmt import now_utc
from tests.conftest import Actors, get_request_row, jpeg_bytes


async def put_in_state(session: AsyncSession, number: str, state: State, contractor: Contractor) -> None:
    """Перевести заявку в нужное состояние напрямую в БД (для параметризованных тестов переходов)."""
    request = await get_request_row(session, number)
    now = now_utc()
    if state == State.NEW_UNVERIFIED:
        return
    request.verified_at = now - timedelta(minutes=10)
    if state == State.NEW_VERIFIED:
        pass
    elif state in (State.ASSIGNED, State.IN_PROGRESS, State.DONE):
        request.status = Status.ASSIGNED
        request.contractor_id = contractor.id
        request.assigned_at = request.first_assigned_at = now - timedelta(minutes=5)
        if state in (State.IN_PROGRESS, State.DONE):
            request.status = Status.IN_PROGRESS
            request.started_at = now - timedelta(minutes=3)
        if state == State.DONE:
            request.status = Status.DONE
            request.done_at = now - timedelta(minutes=1)
    elif state == State.REJECTED:
        request.status = Status.REJECTED
        request.rejected_at = now
        request.reject_reason = "duplicate"
    await session.commit()


async def upload_after(client: AsyncClient, actors: Actors, number: str, executor: Any = None) -> None:
    executor = executor or actors.executor
    response = await client.post(
        f"/api/executor/requests/{number}/photos",
        data={"kind": "after"},
        files={"photo": ("after.jpg", jpeg_bytes(color=(40, 160, 90)), "image/jpeg")},
        headers=executor.headers,
    )
    assert response.status_code == 201, response.text


async def full_cycle(client: AsyncClient, actors: Actors, number: str, contractor: Contractor) -> None:
    """Проверить → назначить → взять в работу → фото «После» → выполнить."""
    h_m = actors.manager.headers
    assert (await client.post(f"/api/arm/requests/{number}/verify", headers=h_m)).status_code == 200
    r = await client.post(
        f"/api/arm/requests/{number}/assign", json={"contractor_id": str(contractor.id)}, headers=h_m
    )
    assert r.status_code == 200, r.text
    assert (
        await client.post(f"/api/executor/requests/{number}/start", headers=actors.executor.headers)
    ).status_code == 200
    await upload_after(client, actors, number)
    r = await client.post(f"/api/executor/requests/{number}/complete", headers=actors.executor.headers)
    assert r.status_code == 200, r.text
