"""Матрица прав: каждый эндпоинт × каждая роль, включая гостя (SPEC §6)."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.enums import Role
from app.services.request_flow import State
from tests.conftest import Actors, contractor_by_name, jpeg_bytes, make_user
from tests.helpers import put_in_state

ALL = {"guest", "resident", "executor", "manager", "admin"}
AUTH = ALL - {"guest"}
STAFF = {"manager", "admin"}

# method, path, разрешённые роли. {n} — номер заявки, {x} — произвольный UUID.
ENDPOINTS: list[tuple[str, str, set[str]]] = [
    ("GET", "/api/health", ALL),
    ("GET", "/api/public/categories", ALL),
    ("GET", "/api/public/map/requests", ALL),
    ("GET", "/api/public/requests/nearby?lat=57.76&lon=40.93", ALL),
    ("GET", "/api/public/requests/{n}/status", ALL),
    ("GET", "/api/public/vehicles", ALL),
    ("GET", "/api/geo/search?q=Советская", ALL),
    ("GET", "/api/geo/reverse?lat=57.76&lon=40.95", ALL),
    ("GET", "/api/auth/me", AUTH),
    ("PATCH", "/api/auth/me", AUTH),
    ("POST", "/api/auth/change-password", AUTH),
    ("POST", "/api/requests", {"resident"}),
    ("GET", "/api/requests/my", {"resident"}),
    ("GET", "/api/requests/my/{n}", {"resident"}),
    ("GET", "/api/notifications", AUTH),
    ("GET", "/api/notifications/unread-count", AUTH),
    ("POST", "/api/notifications/read", AUTH),
    ("GET", "/api/arm/requests", STAFF),
    ("GET", "/api/arm/requests/export.xlsx", STAFF),
    ("GET", "/api/arm/requests/{n}", STAFF),
    ("PATCH", "/api/arm/requests/{n}", STAFF),
    ("POST", "/api/arm/requests/{n}/verify", STAFF),
    ("POST", "/api/arm/requests/{n}/reject", STAFF),
    ("POST", "/api/arm/requests/{n}/assign", STAFF),
    ("POST", "/api/arm/requests/{n}/reveal-phone", STAFF),
    ("GET", "/api/arm/map/requests", STAFF),
    ("GET", "/api/arm/contractors", STAFF),
    ("POST", "/api/arm/contractors", {"admin"}),
    ("PATCH", "/api/arm/contractors/{x}", {"admin"}),
    ("GET", "/api/arm/streets", STAFF),
    ("GET", "/api/arm/street-assignments", STAFF),
    ("POST", "/api/arm/street-assignments", STAFF),
    ("PATCH", "/api/arm/street-assignments/{x}", STAFF),
    ("DELETE", "/api/arm/street-assignments/{x}", STAFF),
    ("GET", "/api/arm/badge", STAFF),
    ("GET", "/api/executor/requests", {"executor"}),
    ("GET", "/api/executor/requests/{n}", {"executor"}),
    ("POST", "/api/executor/requests/{n}/start", {"executor"}),
    ("POST", "/api/executor/requests/{n}/complete", {"executor"}),
    ("POST", "/api/executor/requests/{n}/decline", {"executor"}),
    ("POST", "/api/executor/requests/{n}/photos", {"executor"}),
    ("GET", "/api/reports/summary", STAFF),
    ("GET", "/api/reports/export.xlsx", STAFF),
    ("GET", "/api/reports/export.pdf", STAFF),
    ("GET", "/api/admin/users", {"admin"}),
    ("POST", "/api/admin/users", {"admin"}),
    ("PATCH", "/api/admin/users/{x}", {"admin"}),
    ("GET", "/api/admin/categories", {"admin"}),
    ("POST", "/api/admin/categories", {"admin"}),
    ("PATCH", "/api/admin/categories/{x}", {"admin"}),
    ("GET", "/api/admin/settings", {"admin"}),
    ("PATCH", "/api/admin/settings", {"admin"}),
]

ROLES = ["guest", "resident", "executor", "manager", "admin"]
CASES = [(m, p, allowed, role) for m, p, allowed in ENDPOINTS for role in ROLES]


@pytest.mark.parametrize(
    ("method", "path", "allowed", "role"), CASES, ids=[f"{m} {p} as {r}" for m, p, _, r in CASES]
)
async def test_access_matrix(
    method: str,
    path: str,
    allowed: set[str],
    role: str,
    client: AsyncClient,
    db: AsyncSession,
    actors: Actors,
    create_request,
    sent_emails,
) -> None:
    number = (await create_request())["number"]
    dorservis = await contractor_by_name(db, "Дорсервис")
    await put_in_state(db, number, State.ASSIGNED, dorservis)
    url = path.format(n=number, x=uuid.uuid4())
    actor = actors.by_role(role)
    headers = actor.headers if actor else {}
    kwargs: dict = {"headers": headers}
    if method in ("POST", "PATCH"):
        if path.endswith("/photos"):
            kwargs["files"] = {"photo": ("a.jpg", jpeg_bytes(), "image/jpeg")}
            kwargs["data"] = {"kind": "after"}
        elif path == "/api/requests":
            kwargs["data"] = {}
        else:
            kwargs["json"] = {}
    response = await client.request(method, url, **kwargs)

    if role in allowed:
        assert response.status_code not in (401, 403), f"{role} должен иметь доступ: {response.text}"
    elif role == "guest":
        assert response.status_code == 401, response.text
        assert response.json()["code"] == "unauthorized"
    else:
        assert response.status_code == 403, response.text
        assert response.json()["code"] == "forbidden"


async def test_resident_sees_only_own_requests(client: AsyncClient, actors: Actors, create_request) -> None:
    own = (await create_request(actors.resident))["number"]
    other = (await create_request(actors.resident2))["number"]
    r = await client.get(f"/api/requests/my/{own}", headers=actors.resident.headers)
    assert r.status_code == 200
    r = await client.get(f"/api/requests/my/{other}", headers=actors.resident.headers)
    assert r.status_code == 404
    listing = (await client.get("/api/requests/my", headers=actors.resident.headers)).json()
    assert [i["number"] for i in listing["items"]] == [own]
    assert listing["counts"]["all"] == 1


async def test_resident_cannot_fetch_foreign_photo(
    client: AsyncClient, actors: Actors, create_request
) -> None:
    other = (await create_request(actors.resident2))["number"]
    detail = (await client.get(f"/api/requests/my/{other}", headers=actors.resident2.headers)).json()
    photo_url = detail["photos_before"][0]["url"]
    assert (await client.get(photo_url, headers=actors.resident2.headers)).status_code == 200
    assert (await client.get(photo_url, headers=actors.resident.headers)).status_code == 404
    assert (await client.get(photo_url)).status_code == 401
    assert (await client.get(photo_url, headers=actors.manager.headers)).status_code == 200
    # Исполнитель видит фото только назначенных его организации заявок
    assert (await client.get(photo_url, headers=actors.executor.headers)).status_code == 404


async def test_executor_sees_only_own_contractor(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    sever = await contractor_by_name(db, "СеверДорСтрой")
    dorservis = await contractor_by_name(db, "Дорсервис")
    mine = (await create_request())["number"]
    foreign = (await create_request())["number"]
    await put_in_state(db, mine, State.ASSIGNED, dorservis)
    await put_in_state(db, foreign, State.ASSIGNED, sever)
    assert (
        await client.get(f"/api/executor/requests/{mine}", headers=actors.executor.headers)
    ).status_code == 200
    assert (
        await client.get(f"/api/executor/requests/{foreign}", headers=actors.executor.headers)
    ).status_code == 404
    r = await client.post(f"/api/executor/requests/{foreign}/start", headers=actors.executor.headers)
    assert r.status_code == 404
    listing = (
        await client.get("/api/executor/requests?tab=assigned", headers=actors.executor.headers)
    ).json()
    assert [i["number"] for i in listing["items"]] == [mine]
    assert listing["counts"]["assigned"] == 1


async def test_must_change_password_blocks_role_endpoints(
    client: AsyncClient, db: AsyncSession, actors: Actors
) -> None:
    staff = await make_user(db, Role.manager)
    staff.user.must_change_password = True
    await db.commit()
    r = await client.get("/api/arm/requests", headers=staff.headers)
    assert r.status_code == 403
    assert r.json()["code"] == "password_change_required"
    # /auth/me доступен, чтобы фронтенд показал форму смены пароля
    me = await client.get("/api/auth/me", headers=staff.headers)
    assert me.status_code == 200 and me.json()["must_change_password"] is True


async def test_inactive_user_token_rejected(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    actors.manager.user.is_active = False
    await db.merge(actors.manager.user)
    await db.commit()
    r = await client.get("/api/arm/requests", headers=actors.manager.headers)
    assert r.status_code == 401


async def test_invalid_token_is_401(client: AsyncClient, db: AsyncSession) -> None:
    r = await client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert r.status_code == 401
    assert r.json()["code"] == "unauthorized"
