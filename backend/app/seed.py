"""Справочники и демо-данные.

    python -m app.seed               — справочники (категории, улицы, исполнители, закрепления, настройки)
    python -m app.seed --demo        — плюс демо-пользователи и заявки как на макетах
    python -m app.seed --if-empty    — только если база пустая (так работает docker compose up)

Даты демо-заявок считаются от «сейчас», чтобы «сегодня, 14:58» и «Ждёт 49 мин» выглядели живо в любой день.
"""

import argparse
import asyncio
import io
import random
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from PIL import Image, ImageDraw, ImageFont
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import get_sessionmaker
from app.models import (
    Category,
    Contractor,
    Notification,
    Request,
    RequestCounter,
    RequestEvent,
    Setting,
    Street,
    StreetAssignment,
    User,
    Vehicle,
)
from app.models.enums import (
    REJECT_REASON_LABELS,
    ActorKind,
    NotificationKind,
    PhotoKind,
    Role,
    Status,
)
from app.services.fonts import cyrillic_font
from app.services.photos import ProcessedImage, process_image, store_photo
from app.services.settings_store import DEFAULTS
from app.services.timefmt import now_utc, to_msk
from app.services.vehicles import DEMO_FLEET

DEMO_PASSWORD = "demo12345"

CATEGORIES = [
    # code, name, short_name, default_title, sla_hours, sort
    ("pothole", "Ямы", "Яма", "Яма на дороге", 72, 10),
    ("ice", "Гололёд", "Гололёд", "Гололёд", 6, 20),
    ("snow", "Снежные заносы", "Снежный занос", "Снежный занос", 24, 30),
    ("sign", "Дорожные знаки", "Дорожный знак", "Повреждён дорожный знак", 48, 40),
    ("sidewalk", "Тротуары", "Тротуар", "Проблема на тротуаре", 24, 50),
]

CONTRACTORS = [
    ("dorservis", "МУП «Дорсервис»", "dorservis@dk.local", "+7 4942 00-00-01"),
    ("sever", "ООО «СеверДорСтрой»", "severdorstroy@dk.local", "+7 4942 00-00-02"),
    ("chisty", "ООО «Чистый город»", "chistygorod@dk.local", "+7 4942 00-00-03"),
]

# Центроиды получены один раз через Nominatim (OpenStreetMap), см. docs/decisions.md
STREETS: list[tuple[str, list[str], float, float]] = [
    ("ул. Советская", ["Советская улица", "улица Советская"], 57.76079, 40.95638),
    ("ул. Никитская", ["Никитская улица", "улица Никитская"], 57.76375, 40.95830),
    ("ул. Шагова", ["улица Шагова"], 57.77058, 40.95251),
    ("проспект Мира", ["пр-т Мира", "просп. Мира"], 57.77403, 40.93992),
    ("ул. Ленина", ["улица Ленина"], 57.77929, 40.93586),
    ("ул. Свердлова", ["улица Свердлова"], 57.76727, 40.93036),
    ("Магистральная ул.", ["Магистральная улица", "улица Магистральная"], 57.72802, 40.89861),
    ("ул. Беговая", ["Беговая улица", "улица Беговая"], 57.77870, 40.94785),
    ("проспект Текстильщиков", ["пр-т Текстильщиков", "просп. Текстильщиков"], 57.77464, 40.91579),
    ("ул. Островского", ["улица Островского"], 57.77164, 40.91405),
    ("ул. Симановского", ["улица Симановского"], 57.77786, 40.91680),
    ("ул. Горная", ["Горная улица", "улица Горная"], 57.76361, 40.93441),
    ("ул. Подлипаева", ["улица Подлипаева"], 57.75738, 40.94589),
    ("ул. Скворцова", ["улица Скворцова"], 57.77044, 40.96578),
    ("ул. Индустриальная", ["Индустриальная улица", "улица Индустриальная"], 57.75061, 41.01638),
    ("ул. Кинешемское шоссе", ["Кинешемское шоссе"], 57.74583, 41.00920),
]

# (улица, категория или None = все, исполнитель, авто)
ASSIGNMENTS: list[tuple[str, str | None, str, bool]] = [
    ("ул. Советская", None, "dorservis", False),
    ("проспект Мира", None, "dorservis", False),
    ("ул. Шагова", None, "dorservis", False),
    ("ул. Подлипаева", None, "dorservis", False),
    ("ул. Скворцова", None, "dorservis", False),
    ("ул. Никитская", None, "dorservis", False),
    ("ул. Никитская", "snow", "chisty", False),
    ("ул. Ленина", None, "sever", True),
    ("ул. Свердлова", None, "sever", False),
    ("Магистральная ул.", None, "sever", False),
    ("ул. Беговая", None, "sever", False),
    ("ул. Индустриальная", None, "sever", True),
    ("ул. Кинешемское шоссе", None, "sever", False),
    ("проспект Текстильщиков", None, "chisty", True),
    ("ул. Островского", None, "chisty", False),
    ("ул. Симановского", None, "chisty", False),
    ("ул. Горная", None, "chisty", False),
]

STAFF = [
    # email, full_name, role, contractor key, phone
    ("admin@dk.local", "Андрей Н.", Role.admin, None, None),
    ("manager@dk.local", "Ольга С.", Role.manager, None, None),
    ("executor@dk.local", "Пётр К.", Role.executor, "dorservis", "+7 900 111-22-33"),
    ("executor2@dk.local", "Сергей В.", Role.executor, "sever", "+7 900 111-22-34"),
    ("executor3@dk.local", "Николай Б.", Role.executor, "chisty", "+7 900 111-22-35"),
]

# email, имя, телефон, дал ли согласие на обработку ПД
RESIDENTS = [
    ("resident@dk.local", "Иван П.", "+7 900 000-00-41", True),
    ("resident2@dk.local", "Мария Л.", "+7 900 000-00-52", True),
    ("resident3@dk.local", "Алексей Р.", None, True),
    # Житель без согласия: на нём видно, что чат-бот начинает с шага согласия (и это проверяет e2e)
    ("resident4@dk.local", "Елена К.", None, False),
]


# --- Справочники ----------------------------------------------------------------------------


async def seed_reference(session: AsyncSession) -> None:
    if not await session.scalar(select(func.count()).select_from(Category)):
        for code, name, short, title, sla, sort in CATEGORIES:
            session.add(
                Category(
                    code=code, name=name, short_name=short, default_title=title, sla_hours=sla, sort=sort
                )
            )
    if not await session.scalar(select(func.count()).select_from(Contractor)):
        for _, name, email, phone in CONTRACTORS:
            session.add(Contractor(name=name, email=email, phone=phone))
    if not await session.scalar(select(func.count()).select_from(Street)):
        for name, aliases, lat, lon in STREETS:
            session.add(Street(name=name, aliases=aliases, lat=lat, lon=lon))
    await session.flush()

    if not await session.scalar(select(func.count()).select_from(StreetAssignment)):
        streets = {s.name: s for s in (await session.execute(select(Street))).scalars()}
        categories = {c.code: c for c in (await session.execute(select(Category))).scalars()}
        contractors = await _contractors_by_key(session)
        for street_name, category_code, contractor_key, auto in ASSIGNMENTS:
            session.add(
                StreetAssignment(
                    street_id=streets[street_name].id,
                    category_id=categories[category_code].id if category_code else None,
                    contractor_id=contractors[contractor_key].id,
                    auto_assign=auto,
                )
            )
    if not await session.scalar(select(func.count()).select_from(Vehicle)):
        by_name = {c.name: c for c in (await session.execute(select(Contractor))).scalars()}
        for code, kind, tracker_id, contractor_name in DEMO_FLEET:
            owner = by_name.get(contractor_name)
            session.add(
                Vehicle(
                    code=code,
                    kind=kind,
                    tracker_id=tracker_id,
                    contractor_id=owner.id if owner else None,
                )
            )
    for key, value in DEFAULTS.items():
        if await session.get(Setting, key) is None:
            session.add(Setting(key=key, value=value))
    await session.flush()


async def _contractors_by_key(session: AsyncSession) -> dict[str, Contractor]:
    by_name = {c.name: c for c in (await session.execute(select(Contractor))).scalars()}
    return {key: by_name[name] for key, name, _, _ in CONTRACTORS if name in by_name}


# --- Демо: пользователи ---------------------------------------------------------------------


async def seed_users(session: AsyncSession) -> dict[str, User]:
    """Демо-пользователи. Уже существующих не трогает — так в старую базу можно добавить новых."""
    contractors = await _contractors_by_key(session)
    password = hash_password(DEMO_PASSWORD)
    policy = get_settings().pd_policy_version
    now = now_utc()
    existing = {u.email: u for u in (await session.execute(select(User))).scalars()}
    users: dict[str, User] = {}
    for email, name, role, contractor_key, phone in STAFF:
        if email in existing:
            users[email] = existing[email]
            continue
        user = User(
            email=email,
            password_hash=password,
            full_name=name,
            phone=phone,
            role=role,
            contractor_id=contractors[contractor_key].id if contractor_key else None,
            created_at=now - timedelta(days=60),
        )
        session.add(user)
        users[email] = user
    for email, name, phone, consent in RESIDENTS:
        if email in existing:
            users[email] = existing[email]
            continue
        user = User(
            email=email,
            password_hash=password,
            full_name=name,
            phone=phone,
            role=Role.resident,
            pd_consent_at=now - timedelta(days=40) if consent else None,
            pd_policy_version=policy if consent else None,
            created_at=now - timedelta(days=40),
        )
        session.add(user)
        users[email] = user
    await session.flush()
    return users


# --- Демо: фото-заглушки --------------------------------------------------------------------


def placeholder_photo(label: str, seed: int = 0) -> bytes:
    """Серая штриховка с подписью — как на макетах."""
    width, height = 1200, 900
    shade = 226 + (seed % 3) * 4
    img = Image.new("RGB", (width, height), (shade, shade + 3, shade + 8))
    draw = ImageDraw.Draw(img)
    stripe = (shade - 14, shade - 10, shade - 4)
    for x in range(-height, width, 48):
        draw.line([(x, height), (x + height, 0)], fill=stripe, width=18)
    font_path = cyrillic_font()
    font: Any
    try:
        font = ImageFont.truetype(font_path, 54) if font_path else ImageFont.load_default(54)
    except OSError:
        font = ImageFont.load_default()
    box = draw.textbbox((0, 0), label, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    draw.text(((width - tw) / 2, (height - th) / 2), label, fill=(91, 107, 127), font=font)
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=85)
    return out.getvalue()


# --- Демо: заявки ---------------------------------------------------------------------------


@dataclass
class DemoRequest:
    number: int
    category: str
    title: str | None
    address: str
    street: str
    status: Status
    author: str
    created: timedelta  # насколько раньше «сейчас»
    note: str | None = None
    comment: str | None = None
    lat: float | None = None
    lon: float | None = None
    contractor: str | None = None
    verify_after: timedelta | None = None
    assign_after: timedelta | None = None
    auto: bool = False
    seen: bool = True
    start_after: timedelta | None = None
    done_after: timedelta | None = None
    reject_after: timedelta | None = None
    reject_reason: str | None = None
    reject_comment: str | None = None
    location_source: str = "gps"
    extra: dict[str, Any] = field(default_factory=dict)


M = timedelta(minutes=1)
H = timedelta(hours=1)
D = timedelta(days=1)


def _today_at(now: datetime, hh: int, mm: int, days_ago: int = 0) -> timedelta:
    """Смещение назад от «сейчас» до hh:mm (МСК) N дней назад; не в будущем."""
    local = to_msk(now)
    target = (local - timedelta(days=days_ago)).replace(hour=hh, minute=mm, second=0, microsecond=0)
    delta = local - target
    return max(delta, timedelta(minutes=3))


def mock_requests(now: datetime) -> list[DemoRequest]:
    """Заявки с макетов: номера, статусы, категории и адреса те же."""
    return [
        DemoRequest(
            152,
            "pothole",
            None,
            "ул. Шагова, 31",
            "ул. Шагова",
            Status.NEW,
            "resident2@dk.local",
            12 * M,
            comment="Глубокая яма у пешеходного перехода",
        ),
        DemoRequest(
            151,
            "snow",
            "Снежный занос во дворе",
            "ул. Никитская, 66",
            "ул. Никитская",
            Status.NEW,
            "resident@dk.local",
            49 * M,
            note="двор",
            lat=57.76402,
            lon=40.95761,
            comment="Двор завалило после чистки дороги, машины не могут выехать.",
        ),
        DemoRequest(
            150,
            "ice",
            None,
            "ул. Советская, 102",
            "ул. Советская",
            Status.NEW,
            "resident3@dk.local",
            83 * M,
            location_source="map",
        ),
        DemoRequest(
            147,
            "ice",
            "Гололёд на тротуаре",
            "проспект Мира, 12",
            "проспект Мира",
            Status.IN_PROGRESS,
            "resident@dk.local",
            max(_today_at(now, 9, 12), 5 * H),
            note="у остановки «Площадь Мира»",
            comment="Скользко у остановки",
            contractor="dorservis",
            verify_after=19 * M,
            assign_after=28 * M,
            start_after=113 * M,
        ),
        DemoRequest(
            139,
            "pothole",
            "Яма на проезжей части",
            "ул. Советская, 45",
            "ул. Советская",
            Status.IN_PROGRESS,
            "resident2@dk.local",
            max(_today_at(now, 8, 3), 6 * H),
            contractor="dorservis",
            verify_after=12 * M,
            assign_after=17 * M,
            start_after=157 * M,
        ),
        DemoRequest(
            136,
            "snow",
            "Снежный вал у остановки",
            "ул. Ленина, 88",
            "ул. Ленина",
            Status.ASSIGNED,
            "resident3@dk.local",
            _today_at(now, 19, 30, days_ago=1),
            contractor="sever",
            verify_after=12 * M,
            assign_after=12 * M,
            auto=True,
            seen=False,
        ),
        DemoRequest(
            128,
            "sign",
            "Упавший дорожный знак",
            "ул. Свердлова, 30",
            "ул. Свердлова",
            Status.DONE,
            "resident2@dk.local",
            _today_at(now, 11, 15, days_ago=1),
            contractor="sever",
            verify_after=9 * M,
            assign_after=21 * M,
            start_after=2 * H,
            done_after=5 * H,
        ),
        DemoRequest(
            126,
            "sidewalk",
            None,
            "Магистральная ул., 20",
            "Магистральная ул.",
            Status.REJECTED,
            "resident3@dk.local",
            _today_at(now, 10, 2, days_ago=1),
            reject_after=24 * M,
            reject_reason="duplicate",
            reject_comment="Повтор заявки № 2026-0119",
        ),
        DemoRequest(
            122,
            "pothole",
            "Яма на проезжей части",
            "ул. Шагова, 150",
            "ул. Шагова",
            Status.DONE,
            "resident@dk.local",
            4 * D + 5 * H,
            contractor="dorservis",
            verify_after=14 * M,
            assign_after=23 * M,
            start_after=20 * H,
            done_after=44 * H,
        ),
        DemoRequest(
            98,
            "sign",
            "Повреждён дорожный знак",
            "ул. Беговая, 7",
            "ул. Беговая",
            Status.ASSIGNED,
            "resident@dk.local",
            9 * D + 2 * H,
            contractor="sever",
            verify_after=11 * M,
            assign_after=31 * M,
        ),
        DemoRequest(
            71,
            "pothole",
            "Яма на тротуаре",
            "ул. Ленина, 3",
            "ул. Ленина",
            Status.REJECTED,
            "resident@dk.local",
            16 * D + 3 * H,
            reject_after=40 * M,
            reject_reason="duplicate",
            reject_comment="Уже есть заявка на этот участок",
        ),
    ]


RANDOM_TITLES = {
    "pothole": ["Яма на дороге", "Яма на проезжей части", "Провал асфальта", "Выбоина у перекрёстка"],
    "ice": ["Гололёд", "Гололёд на тротуаре", "Наледь у остановки", "Скользкий спуск"],
    "snow": ["Снежный занос", "Не убран снег во дворе", "Снежный вал на обочине", "Занос на остановке"],
    "sign": ["Повреждён дорожный знак", "Упавший дорожный знак", "Знак закрыт снегом"],
    "sidewalk": ["Проблема на тротуаре", "Разбитая плитка", "Тротуар не почищен"],
}

RANDOM_COMMENTS = [
    None,
    None,
    "Опасно для пешеходов",
    "Машины объезжают по встречной",
    "Проблема уже неделю",
    "Рядом школа",
    None,
]


def random_requests(rng: random.Random, used: set[int], count: int = 40) -> list[DemoRequest]:
    pool = [n for n in range(1, 152) if n not in used]
    numbers = sorted(rng.sample(pool, count))
    ages = sorted((rng.uniform(1.2, 30.0) for _ in range(count)), reverse=True)
    rule_by_street: dict[str, list[tuple[str | None, str, bool]]] = {}
    for street_name, cat, contractor, auto in ASSIGNMENTS:
        rule_by_street.setdefault(street_name, []).append((cat, contractor, auto))
    out = []
    for number, age_days in zip(numbers, ages, strict=True):
        street_name, _, lat, lon = rng.choice(STREETS)
        category = rng.choice([c[0] for c in CATEGORIES])
        rules = rule_by_street.get(street_name, [])
        exact = [r for r in rules if r[0] == category]
        rule = exact[0] if exact else next((r for r in rules if r[0] is None), None)
        contractor = rule[1] if rule else rng.choice([c[0] for c in CONTRACTORS])
        roll = rng.random()
        if age_days > 3:
            status = Status.DONE if roll < 0.72 else (Status.REJECTED if roll < 0.86 else Status.IN_PROGRESS)
        else:
            status = (
                Status.DONE
                if roll < 0.35
                else Status.IN_PROGRESS
                if roll < 0.6
                else Status.ASSIGNED
                if roll < 0.8
                else Status.REJECTED
            )
        verify = timedelta(minutes=rng.randint(2, 7))
        assign = timedelta(minutes=rng.randint(1, 6))
        sla = {c[0]: c[4] for c in CATEGORIES}[category]
        start = timedelta(minutes=rng.randint(30, 8 * 60))
        # Большинство укладывается в норматив, часть — с просрочкой
        done = (
            timedelta(hours=rng.uniform(0.3, 1.6) * sla) if sla > 6 else timedelta(hours=rng.uniform(1.5, 9))
        )
        done = max(done, start + timedelta(minutes=40))
        age = timedelta(days=age_days)
        if verify + assign + done >= age:
            done = max(age - verify - assign - timedelta(minutes=30), start + timedelta(minutes=20))
            if verify + assign + done >= age:
                status = Status.IN_PROGRESS if status == Status.DONE else status
        reasons = list(REJECT_REASON_LABELS.keys())
        reason = rng.choice(["duplicate", "duplicate", "fake", "out_of_city", "not_road", "other"])
        assert reason in reasons
        out.append(
            DemoRequest(
                number=number,
                category=category,
                title=rng.choice(RANDOM_TITLES[category]),
                address=f"{street_name}, {rng.randint(1, 160)}",
                street=street_name,
                status=status,
                author=rng.choice([r[0] for r in RESIDENTS[1:] if r[3]]),
                created=age,
                comment=rng.choice(RANDOM_COMMENTS),
                lat=lat + rng.uniform(-0.0025, 0.0025),
                lon=lon + rng.uniform(-0.004, 0.004),
                contractor=contractor if status not in (Status.REJECTED,) else None,
                verify_after=verify,
                assign_after=assign,
                auto=bool(rule and rule[2]),
                start_after=start if status in (Status.IN_PROGRESS, Status.DONE) else None,
                done_after=done if status == Status.DONE else None,
                reject_after=timedelta(minutes=rng.randint(10, 60)) if status == Status.REJECTED else None,
                reject_reason=reason if status == Status.REJECTED else None,
                reject_comment="Описание не соответствует фото" if reason == "other" else None,
                location_source=rng.choice(["gps", "gps", "gps", "map", "search"]),
            )
        )
    return out


class DemoBuilder:
    def __init__(self, session: AsyncSession, users: dict[str, User], now: datetime):
        self.session = session
        self.users = users
        self.now = now
        self.year = to_msk(now).year
        self.photo_before = process_image(placeholder_photo("Фото жителя"))
        self.photo_after = process_image(placeholder_photo("После работ", seed=1))

    async def load(self) -> None:
        self.categories = {c.code: c for c in (await self.session.execute(select(Category))).scalars()}
        self.streets = {s.name: s for s in (await self.session.execute(select(Street))).scalars()}
        self.contractors = await _contractors_by_key(self.session)
        self.manager = self.users["manager@dk.local"]
        self.executors = {
            "dorservis": self.users["executor@dk.local"],
            "sever": self.users["executor2@dk.local"],
            "chisty": self.users["executor3@dk.local"],
        }

    def _event(
        self,
        request: Request,
        at: datetime,
        action: str,
        actor: User | None,
        from_status: str | None = None,
        to_status: str | None = None,
        data: dict[str, Any] | None = None,
    ) -> None:
        self.session.add(
            RequestEvent(
                request_id=request.id,
                at=at,
                actor_id=actor.id if actor else None,
                actor_kind=ActorKind.user if actor else ActorKind.system,
                action=action,
                from_status=from_status,
                to_status=to_status,
                data=data or {},
            )
        )

    def _notify(
        self, request: Request, author: User, at: datetime, body: str, status: str, title: str | None = None
    ) -> None:
        self.session.add(
            Notification(
                user_id=author.id,
                request_id=request.id,
                kind=NotificationKind.status_changed,
                title=title or f"Заявка № {request.number}",
                body=body,
                link=f"/cabinet/{request.number}",
                status=status,
                created_at=at,
                read_at=at if self.now - at > D else None,
            )
        )

    def _photo(self, request: Request, processed: ProcessedImage, kind: str, by: User, at: datetime) -> None:
        photo = store_photo(processed, request_id=request.id, kind=kind, uploaded_by=by.id)
        photo.created_at = at
        self.session.add(photo)

    async def add(self, spec: DemoRequest) -> Request:
        category = self.categories[spec.category]
        street = self.streets[spec.street]
        author = self.users[spec.author]
        created = self.now - spec.created
        lat = spec.lat if spec.lat is not None else street.lat + random.uniform(-0.0015, 0.0015)
        lon = spec.lon if spec.lon is not None else street.lon + random.uniform(-0.002, 0.002)
        request = Request(
            id=uuid.uuid4(),
            number=f"{self.year}-{spec.number:04d}",
            author_id=author.id,
            category_id=category.id,
            title=spec.title or category.default_title,
            comment=spec.comment,
            lat=lat,
            lon=lon,
            address=spec.address,
            address_note=spec.note,
            street_id=street.id,
            location_source=spec.location_source,
            status=spec.status,
            consent_at=created - 3 * M,
            source="bot",
            created_at=created,
            updated_at=created,
        )
        self.session.add(request)
        await self.session.flush()
        self._photo(request, self.photo_before, PhotoKind.before, author, created)
        self._event(
            request, created, "created", author, None, Status.NEW, {"photos": 1, "category": category.code}
        )
        self._notify(
            request,
            author,
            created,
            "Статус «Новая». По номеру можно узнать статус, а я напишу, когда он изменится.",
            Status.NEW,
            title=f"Заявка принята № {request.number}",
        )

        contractor = self.contractors.get(spec.contractor) if spec.contractor else None
        suggestion = await self._suggest(street, category)
        if suggestion is not None:
            request.suggested_contractor_id = suggestion.id
            self._event(
                request,
                created + M,
                "contractor_suggested",
                None,
                data={
                    "contractor_id": str(suggestion.id),
                    "contractor_name": suggestion.name,
                    "street": street.name,
                },
            )

        t = created
        if spec.status == Status.REJECTED:
            t = created + (spec.reject_after or 30 * M)
            request.rejected_at = t
            request.reject_reason = spec.reject_reason or "duplicate"
            request.reject_comment = spec.reject_comment
            label = REJECT_REASON_LABELS[request.reject_reason]
            self._event(
                request,
                t,
                "rejected",
                self.manager,
                Status.NEW,
                Status.REJECTED,
                {"reason": request.reject_reason, "reason_label": label, "comment": spec.reject_comment},
            )
            self._notify(
                request,
                author,
                t,
                f"Причина: {label}." + (f" {spec.reject_comment}" if spec.reject_comment else ""),
                Status.REJECTED,
            )
            request.updated_at = t
            return request

        if spec.verify_after is None:
            return request  # NEW, ждёт проверки

        t = created + spec.verify_after
        request.verified_at = t
        request.verified_by = self.manager.id
        self._event(request, t, "verified", self.manager, Status.NEW, Status.NEW)
        self._notify(
            request, author, t, "Заявка проверена менеджером и появилась на карте работ.", Status.NEW
        )

        if contractor is None or spec.assign_after is None:
            request.updated_at = t
            return request

        t = t + spec.assign_after
        request.contractor_id = contractor.id
        request.assigned_at = t
        request.first_assigned_at = t
        request.status = Status.ASSIGNED
        action = "auto_assigned" if spec.auto else "assigned"
        self._event(
            request,
            t,
            action,
            None if spec.auto else self.manager,
            Status.NEW,
            Status.ASSIGNED,
            {"contractor_id": str(contractor.id), "contractor_name": contractor.name},
        )
        self._notify(request, author, t, f"Исполнитель: {contractor.name}", Status.ASSIGNED)
        executor = self.executors[spec.contractor or "dorservis"]
        self.session.add(
            Notification(
                user_id=executor.id,
                request_id=request.id,
                kind=NotificationKind.request_assigned,
                title=f"Новая заявка № {request.number}",
                body=f"{category.short_name} · {request.address}",
                link=f"/executor/{request.number}",
                status=Status.ASSIGNED,
                created_at=t,
                read_at=t + 10 * M if spec.seen else None,
            )
        )
        if spec.seen:
            seen_at = t + timedelta(minutes=random.randint(4, 30))
            if spec.start_after is not None:
                seen_at = min(seen_at, t + spec.start_after)
            request.executor_seen_at = seen_at
            self._event(request, seen_at, "executor_seen", executor)

        if spec.start_after is None:
            request.updated_at = t
            return request
        t = t + spec.start_after
        request.started_at = t
        request.status = Status.IN_PROGRESS
        self._event(request, t, "started", executor, Status.ASSIGNED, Status.IN_PROGRESS)
        self._notify(
            request,
            author,
            t,
            "Бригада выехала на место. Когда работу закончат, пришлю фото «После».",
            Status.IN_PROGRESS,
        )

        if spec.done_after is None:
            request.updated_at = t
            return request
        done_at = created + spec.done_after if created + spec.done_after > t else t + 40 * M
        self._photo(request, self.photo_after, PhotoKind.after, executor, done_at - 5 * M)
        self._event(request, done_at - 5 * M, "photo_added", executor, data={"kind": "after"})
        request.done_at = done_at
        request.status = Status.DONE
        self._event(request, done_at, "completed", executor, Status.IN_PROGRESS, Status.DONE)
        self._notify(
            request,
            author,
            done_at,
            "Работы завершены. Фото «После» можно посмотреть в личном кабинете.",
            Status.DONE,
        )
        request.updated_at = done_at
        return request

    async def _suggest(self, street: Street, category: Category) -> Contractor | None:
        rows = (
            (
                await self.session.execute(
                    select(StreetAssignment).where(StreetAssignment.street_id == street.id)
                )
            )
            .scalars()
            .all()
        )
        exact = [r for r in rows if r.category_id == category.id]
        rule = exact[0] if exact else next((r for r in rows if r.category_id is None), None)
        if rule is None:
            return None
        return next((c for c in self.contractors.values() if c.id == rule.contractor_id), None)


async def seed_demo(session: AsyncSession, now: datetime | None = None) -> None:
    now = now or now_utc()
    if await session.scalar(select(User.id).where(User.email == "resident@dk.local")):
        before = await session.scalar(select(func.count()).select_from(User))
        await seed_users(session)  # добавит демо-пользователей, появившихся в новых версиях
        added = (await session.scalar(select(func.count()).select_from(User)) or 0) - (before or 0)
        print("Демо-данные уже есть — пропускаю" + (f" (добавлено пользователей: {added})" if added else ""))
        return
    users = await seed_users(session)
    builder = DemoBuilder(session, users, now)
    await builder.load()
    rng = random.Random(20261128)
    random.seed(20261128)
    mocks = mock_requests(now)
    specs = mocks + random_requests(rng, {m.number for m in mocks})
    max_number = 0
    for spec in sorted(specs, key=lambda s: s.number):
        await builder.add(spec)
        max_number = max(max_number, spec.number)
    counter = await session.get(RequestCounter, builder.year)
    if counter is None:
        session.add(RequestCounter(year=builder.year, last_value=max_number))
    else:
        counter.last_value = max(counter.last_value, max_number)
    await session.flush()


async def is_empty(session: AsyncSession) -> bool:
    return not await session.scalar(select(func.count()).select_from(Category))


async def run(demo: bool, if_empty: bool) -> None:
    async with get_sessionmaker()() as session:
        if if_empty and not await is_empty(session):
            print("База не пустая — seed пропущен")
            return
        await seed_reference(session)
        if demo:
            await seed_demo(session)
        await session.commit()
    print("Готово" + (" (с демо-данными)" if demo else ""))


def main() -> None:
    parser = argparse.ArgumentParser(description="Справочники и демо-данные «Дорожный Контроль»")
    parser.add_argument("--demo", action="store_true", help="добавить демо-пользователей и заявки")
    parser.add_argument("--if-empty", action="store_true", help="только если база пустая")
    args = parser.parse_args()
    asyncio.run(run(args.demo, args.if_empty))


if __name__ == "__main__":
    main()
