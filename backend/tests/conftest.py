"""Тесты бэкенда идут на настоящем PostgreSQL (TEST_DATABASE_URL). Внешние сервисы мокаются.

База для тестов пересоздаётся в начале прогона и мигрируется Alembic'ом. Перед каждым тестом
данные очищаются (триггер журнала на время очистки отключается владельцем таблицы).
"""

import asyncio
import io
import os
import tempfile
import uuid
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_TMP = tempfile.mkdtemp(prefix="dk-test-")
os.environ.setdefault("TEST_DATABASE_URL", "postgresql+asyncpg://dk:dk-local-password@localhost:5432/dk_test")
os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
os.environ["UPLOAD_DIR"] = str(Path(_TMP) / "uploads")
os.environ["SMTP_ENABLED"] = "false"
os.environ["NOMINATIM_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "true"
os.environ["COOKIE_SECURE"] = "false"
os.environ["LOG_LEVEL"] = "WARNING"

import asyncpg  # noqa: E402
import pytest  # noqa: E402
from alembic.config import Config  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from PIL import Image  # noqa: E402
from sqlalchemy import select, text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession  # noqa: E402

from alembic import command  # noqa: E402
from app.core import ratelimit  # noqa: E402
from app.core.security import create_access_token, hash_password  # noqa: E402
from app.db import session as db_session  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import Category, Contractor, Request, Street, User  # noqa: E402
from app.models.enums import Role  # noqa: E402
from app.seed import seed_reference  # noqa: E402
from app.services import geo, mailer  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parents[1]
TEST_URL = os.environ["TEST_DATABASE_URL"]
PASSWORD = "secret-pass-123"
_PASSWORD_HASH = hash_password(PASSWORD)

DATA_TABLES = [
    "notifications",
    "request_events",
    "photos",
    "requests",
    "request_counters",
    "refresh_tokens",
    "users",
    "street_assignments",
    "streets",
    "vehicles",
    "contractors",
    "categories",
    "settings",
]


def _plain_dsn(url: str, database: str | None = None) -> str:
    u = make_url(url).set(drivername="postgresql")
    if database is not None:
        u = u.set(database=database)
    return u.render_as_string(hide_password=False)


async def _recreate_database() -> None:
    url = make_url(TEST_URL)
    name = url.database
    assert name and "test" in name, "TEST_DATABASE_URL должен указывать на отдельную тестовую базу"
    conn = await asyncpg.connect(_plain_dsn(TEST_URL, "postgres"))
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await conn.execute(f'CREATE DATABASE "{name}"')
    finally:
        await conn.close()


def _migrate() -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.attributes["database_url"] = TEST_URL
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")


@pytest.fixture(scope="session")
async def engine() -> AsyncIterator[AsyncEngine]:
    await _recreate_database()
    await asyncio.to_thread(_migrate)  # env.py сам запускает свой event loop
    eng = db_session.configure_engine(TEST_URL)
    yield eng
    await eng.dispose()


async def _truncate(eng: AsyncEngine) -> None:
    async with eng.begin() as conn:
        await conn.execute(text("ALTER TABLE request_events DISABLE TRIGGER USER"))
        await conn.execute(text(f"TRUNCATE {', '.join(DATA_TABLES)} RESTART IDENTITY CASCADE"))
        await conn.execute(text("ALTER TABLE request_events ENABLE TRIGGER USER"))


@pytest.fixture
async def db(engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """Чистая база со справочниками; сессия для подготовки данных и проверок."""
    await _truncate(engine)
    ratelimit.reset_all()
    geo.nominatim.cache.clear()
    maker = db_session.get_sessionmaker()
    async with maker() as session:
        await seed_reference(session)
        await session.commit()
    async with maker() as session:
        yield session


@pytest.fixture
def app(db: AsyncSession) -> Any:
    return create_app()


@pytest.fixture
async def client(app: Any) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.fixture
def sent_emails(monkeypatch: pytest.MonkeyPatch) -> list[mailer.OutgoingEmail]:
    sent: list[mailer.OutgoingEmail] = []
    monkeypatch.setattr(mailer, "send_email", lambda message: sent.append(message))
    return sent


@dataclass
class Actor:
    user: User
    token: str

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    @property
    def id(self) -> uuid.UUID:
        return self.user.id


async def contractor_by_name(session: AsyncSession, fragment: str) -> Contractor:
    rows = (await session.execute(select(Contractor))).scalars().all()
    return next(c for c in rows if fragment in c.name)


async def make_user(
    session: AsyncSession,
    role: Role,
    *,
    email: str | None = None,
    contractor: Contractor | None = None,
    phone: str | None = None,
    name: str = "Тест Тестов",
    notify_in_bot: bool = True,
) -> Actor:
    user = User(
        email=email or f"{role.value}-{uuid.uuid4().hex[:8]}@test.local",
        password_hash=_PASSWORD_HASH,
        full_name=name,
        phone=phone,
        role=role,
        contractor_id=contractor.id if contractor else None,
        notify_in_bot=notify_in_bot,
    )
    session.add(user)
    await session.commit()
    return Actor(user=user, token=create_access_token(user.id, user.role))


@dataclass
class Actors:
    resident: Actor
    resident2: Actor
    executor: Actor  # МУП «Дорсервис»
    executor2: Actor  # ООО «СеверДорСтрой»
    manager: Actor
    admin: Actor

    def by_role(self, role: str) -> Actor | None:
        return {
            "resident": self.resident,
            "executor": self.executor,
            "manager": self.manager,
            "admin": self.admin,
        }.get(role)


@pytest.fixture
async def actors(db: AsyncSession) -> Actors:
    dorservis = await contractor_by_name(db, "Дорсервис")
    sever = await contractor_by_name(db, "СеверДорСтрой")
    return Actors(
        resident=await make_user(
            db, Role.resident, email="ivan@test.local", phone="+7 900 000-00-41", name="Иван Петров"
        ),
        resident2=await make_user(db, Role.resident, email="maria@test.local", name="Мария Л."),
        executor=await make_user(db, Role.executor, contractor=dorservis, name="Пётр К."),
        executor2=await make_user(db, Role.executor, contractor=sever, name="Сергей В."),
        manager=await make_user(db, Role.manager, name="Ольга С."),
        admin=await make_user(db, Role.admin, name="Андрей Н."),
    )


def jpeg_bytes(
    size: tuple[int, int] = (640, 480),
    color: tuple[int, int, int] = (120, 130, 140),
    exif: bytes | None = None,
) -> bytes:
    img = Image.new("RGB", size, color)
    out = io.BytesIO()
    kwargs: dict[str, Any] = {"format": "JPEG", "quality": 80}
    if exif is not None:
        kwargs["exif"] = exif
    img.save(out, **kwargs)
    return out.getvalue()


async def category_id(session: AsyncSession, code: str) -> uuid.UUID:
    return (await session.execute(select(Category.id).where(Category.code == code))).scalar_one()


async def street(session: AsyncSession, name: str) -> Street:
    return (await session.execute(select(Street).where(Street.name == name))).scalar_one()


CreateFn = Callable[..., Any]


@pytest.fixture
def create_request(client: AsyncClient, db: AsyncSession, actors: Actors) -> CreateFn:
    """Создать заявку через API (как чат-бот). По умолчанию — ул. Горная (закреплена за «Чистым городом»)."""

    async def _create(
        actor: Actor | None = None,
        *,
        category: str = "pothole",
        address: str = "ул. Горная, 5",
        lat: float = 57.76361,
        lon: float = 40.93441,
        photos: int = 1,
        expect: int = 201,
        **extra: Any,
    ) -> dict[str, Any]:
        actor = actor or actors.resident
        data = {
            "category_id": str(await category_id(db, category)),
            "lat": str(lat),
            "lon": str(lon),
            "address": address,
            "location_source": "gps",
            "pd_consent": "true",
            **{k: str(v) for k, v in extra.items()},
        }
        files = [("photos", (f"p{i}.jpg", jpeg_bytes(), "image/jpeg")) for i in range(photos)]
        response = await client.post("/api/requests", data=data, files=files or None, headers=actor.headers)
        assert response.status_code == expect, response.text
        return dict(response.json())

    return _create


async def get_request_row(session: AsyncSession, number: str) -> Request:
    query = select(Request).where(Request.number == number).execution_options(populate_existing=True)
    return (await session.execute(query)).scalar_one()
