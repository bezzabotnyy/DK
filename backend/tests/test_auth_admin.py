"""Аутентификация, лимит входа, администрирование, настройки."""

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import PASSWORD, Actors, category_id, contractor_by_name


async def test_register_login_refresh_logout(client: AsyncClient, db: AsyncSession) -> None:
    r = await client.post(
        "/api/auth/register",
        json={
            "email": "New@Test.Local",
            "password": "password1",
            "full_name": "Новый Житель",
            "pd_consent": True,
            "phone": "8 (900) 123-45-67",
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["user"]["role"] == "resident"
    assert body["user"]["email"] == "new@test.local"
    assert body["user"]["phone"] == "+7 900 123-45-67"
    assert body["user"]["pd_consent_at"] is not None
    assert "dk_refresh" in r.headers["set-cookie"]
    assert "HttpOnly" in r.headers["set-cookie"] and "Path=/api/auth" in r.headers["set-cookie"]

    dup = await client.post(
        "/api/auth/register",
        json={"email": "new@test.local", "password": "password1", "full_name": "X", "pd_consent": True},
    )
    assert dup.status_code == 409

    no_consent = await client.post(
        "/api/auth/register",
        json={"email": "x@test.local", "password": "password1", "full_name": "X", "pd_consent": False},
    )
    assert no_consent.status_code == 422

    login = await client.post("/api/auth/login", json={"email": "NEW@test.local", "password": "password1"})
    assert login.status_code == 200
    token = login.json()["access_token"]
    assert (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})).status_code == 200

    old_cookie = client.cookies.get("dk_refresh")
    refreshed = await client.post("/api/auth/refresh")
    assert refreshed.status_code == 200
    new_cookie = client.cookies.get("dk_refresh")
    assert new_cookie and new_cookie != old_cookie
    # Старый refresh-токен после ротации недействителен
    client.cookies.set("dk_refresh", old_cookie or "", path="/api/auth")
    assert (await client.post("/api/auth/refresh")).status_code == 401
    client.cookies.set("dk_refresh", new_cookie, path="/api/auth")
    assert (await client.post("/api/auth/logout")).status_code == 200
    client.cookies.set("dk_refresh", new_cookie, path="/api/auth")
    assert (await client.post("/api/auth/refresh")).status_code == 401


async def test_wrong_password_and_rate_limit(client: AsyncClient, actors: Actors) -> None:
    email = actors.resident.user.email
    codes = [
        (await client.post("/api/auth/login", json={"email": email, "password": "wrong"})).status_code
        for _ in range(6)
    ]
    assert codes[:5] == [401] * 5
    assert codes[5] == 429
    # Другой e-mail с того же IP не заблокирован
    r = await client.post("/api/auth/login", json={"email": actors.manager.user.email, "password": PASSWORD})
    assert r.status_code == 200


async def test_patch_me_and_change_password(client: AsyncClient, actors: Actors) -> None:
    h = actors.resident.headers
    r = await client.patch(
        "/api/auth/me", json={"notify_in_bot": False, "full_name": "Иван Иванов"}, headers=h
    )
    assert r.status_code == 200
    assert r.json()["notify_in_bot"] is False and r.json()["full_name"] == "Иван Иванов"
    r = await client.post(
        "/api/auth/change-password",
        json={"current_password": "bad", "new_password": "another-pass"},
        headers=h,
    )
    assert r.status_code == 422
    r = await client.post(
        "/api/auth/change-password",
        json={"current_password": PASSWORD, "new_password": "another-pass"},
        headers=h,
    )
    assert r.status_code == 200
    login = await client.post(
        "/api/auth/login", json={"email": actors.resident.user.email, "password": "another-pass"}
    )
    assert login.status_code == 200


async def test_admin_creates_staff_with_temporary_password(
    client: AsyncClient, db: AsyncSession, actors: Actors
) -> None:
    sever = await contractor_by_name(db, "СеверДорСтрой")
    h = actors.admin.headers
    r = await client.post(
        "/api/admin/users",
        json={
            "email": "brig@test.local",
            "full_name": "Бригадир",
            "role": "executor",
            "password": "temp-pass-1",
        },
        headers=h,
    )
    assert r.status_code == 422 and r.json()["code"] == "contractor_required"
    r = await client.post(
        "/api/admin/users",
        json={
            "email": "brig@test.local",
            "full_name": "Бригадир",
            "role": "executor",
            "contractor_id": str(sever.id),
            "password": "temp-pass-1",
        },
        headers=h,
    )
    assert r.status_code == 201, r.text
    user = r.json()
    assert user["must_change_password"] is True
    assert user["contractor"]["name"] == "ООО «СеверДорСтрой»"

    login = await client.post("/api/auth/login", json={"email": "brig@test.local", "password": "temp-pass-1"})
    token = login.json()["access_token"]
    eh = {"Authorization": f"Bearer {token}"}
    assert (await client.get("/api/executor/requests", headers=eh)).status_code == 403
    await client.post(
        "/api/auth/change-password",
        json={"current_password": "temp-pass-1", "new_password": "real-pass-1"},
        headers=eh,
    )
    assert (await client.get("/api/executor/requests", headers=eh)).status_code == 200

    # Деактивация
    r = await client.patch(f"/api/admin/users/{user['id']}", json={"is_active": False}, headers=h)
    assert r.json()["is_active"] is False
    assert (await client.get("/api/executor/requests", headers=eh)).status_code == 401
    login = await client.post("/api/auth/login", json={"email": "brig@test.local", "password": "real-pass-1"})
    assert login.status_code == 403

    # Сброс пароля
    r = await client.patch(
        f"/api/admin/users/{user['id']}",
        json={"is_active": True, "reset_password": "reset-pass-1"},
        headers=h,
    )
    assert r.json()["must_change_password"] is True
    login = await client.post(
        "/api/auth/login", json={"email": "brig@test.local", "password": "reset-pass-1"}
    )
    assert login.status_code == 200


async def test_admin_cannot_lock_out_self(client: AsyncClient, actors: Actors) -> None:
    r = await client.patch(
        f"/api/admin/users/{actors.admin.id}", json={"is_active": False}, headers=actors.admin.headers
    )
    assert r.status_code == 409


async def test_settings_and_categories(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    h = actors.admin.headers
    s = (await client.get("/api/admin/settings", headers=h)).json()
    assert s["assign_norm_minutes"] == 15 and s["max_requests_per_day"] == 10 and s["done_visible_days"] == 7
    r = await client.patch("/api/admin/settings", json={"assign_norm_minutes": 20}, headers=h)
    assert r.json()["assign_norm_minutes"] == 20
    bad = await client.patch(
        "/api/admin/settings",
        json={"city_bbox": {"south": 58, "west": 40, "north": 57, "east": 41}},
        headers=h,
    )
    assert bad.status_code == 422

    r = await client.post(
        "/api/admin/categories",
        json={
            "code": "light",
            "name": "Освещение",
            "short_name": "Фонарь",
            "default_title": "Не горит фонарь",
            "sla_hours": 48,
            "sort": 60,
        },
        headers=h,
    )
    assert r.status_code == 201
    cat_id = r.json()["id"]
    assert "light" in [c["code"] for c in (await client.get("/api/public/categories")).json()]
    await client.patch(f"/api/admin/categories/{cat_id}", json={"is_active": False}, headers=h)
    assert "light" not in [c["code"] for c in (await client.get("/api/public/categories")).json()]
    assert (await client.get("/api/admin/categories", headers=h)).status_code == 200
    ice = await category_id(db, "ice")
    r = await client.patch(f"/api/admin/categories/{ice}", json={"sla_hours": 4}, headers=h)
    assert r.json()["sla_hours"] == 4


async def test_contractors_admin_only_write(client: AsyncClient, actors: Actors) -> None:
    r = await client.post("/api/arm/contractors", json={"name": "ООО «Тест»"}, headers=actors.manager.headers)
    assert r.status_code == 403
    r = await client.post(
        "/api/arm/contractors",
        json={"name": "ООО «Тест»", "email": "t@test.local"},
        headers=actors.admin.headers,
    )
    assert r.status_code == 201
    r2 = await client.patch(
        f"/api/arm/contractors/{r.json()['id']}", json={"is_active": False}, headers=actors.admin.headers
    )
    assert r2.json()["is_active"] is False


async def test_successful_logins_are_not_rate_limited(client: AsyncClient, actors: Actors) -> None:
    email = actors.manager.user.email
    codes = [
        (await client.post("/api/auth/login", json={"email": email, "password": PASSWORD})).status_code
        for _ in range(8)
    ]
    assert codes == [200] * 8
