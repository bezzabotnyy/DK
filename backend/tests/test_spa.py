"""Запуск без Docker: бэкенд отдаёт собранный фронтенд и не перехватывает /api."""

from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.main import create_app


async def test_backend_serves_built_frontend(
    db: AsyncSession, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>DK</title>", encoding="utf-8")
    (tmp_path / "assets" / "app-123.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    monkeypatch.setattr(get_settings(), "frontend_dist", str(tmp_path))
    app = create_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        root = await client.get("/")
        assert root.status_code == 200 and "<title>DK</title>" in root.text
        assert root.headers["cache-control"] == "no-cache"

        deep = await client.get("/arm/requests/2026-0151")
        assert deep.status_code == 200 and "<title>DK</title>" in deep.text

        asset = await client.get("/assets/app-123.js")
        assert asset.status_code == 200 and "immutable" in asset.headers["cache-control"]
        assert (await client.get("/favicon.svg")).status_code == 200

        # API не перехватывается: неизвестный путь — JSON 404, здоровье — ок
        missing = await client.get("/api/unknown")
        assert missing.status_code == 404 and missing.json()["code"] == "not_found"
        assert (await client.get("/api/health")).json()["status"] == "ok"

        # Выход за пределы папки сборки не отдаёт файлы
        escape = await client.get("/..%2F..%2Fpyproject.toml")
        assert "<title>DK</title>" in escape.text


async def test_frontend_not_mounted_without_setting(db: AsyncSession) -> None:
    app = create_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get("/cabinet")).status_code == 404
