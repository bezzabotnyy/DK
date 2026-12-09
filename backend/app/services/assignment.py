"""Подбор исполнителя по закреплению улиц (SPEC §5, «Подбор исполнителя»)."""

import math
import re
import uuid
from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Request, Street, StreetAssignment
from app.models.enums import Status

NEAREST_STREET_RADIUS_M = 300.0

_TYPE_WORDS = {
    "ул": "улица",
    "улица": "улица",
    "пр": "проспект",
    "пр-т": "проспект",
    "просп": "проспект",
    "проспект": "проспект",
    "ш": "шоссе",
    "шоссе": "шоссе",
    "пер": "переулок",
    "переулок": "переулок",
    "пл": "площадь",
    "площадь": "площадь",
    "наб": "набережная",
    "набережная": "набережная",
    "б-р": "бульвар",
    "бульвар": "бульвар",
    "проезд": "проезд",
    "мкр": "микрорайон",
    "микрорайон": "микрорайон",
}


def _tokens(name: str) -> tuple[str | None, list[str]]:
    text = name.lower().replace("ё", "е")
    text = re.sub(r"[«»\"'.,()]", " ", text)
    kind: str | None = None
    rest: list[str] = []
    for token in text.split():
        if kind is None and token in _TYPE_WORDS:
            kind = _TYPE_WORDS[token]
        elif token in _TYPE_WORDS:
            continue
        else:
            rest.append(token)
    return kind, sorted(rest)


def normalize_street(name: str) -> str:
    """«ул. Советская» и «Советская улица» → «улица советская»."""
    kind, rest = _tokens(name)
    return f"{kind or 'улица'} {' '.join(rest)}".strip()


def street_core(name: str) -> str:
    """Название без типа улицы: «проспект Мира» → «мира»."""
    return " ".join(_tokens(name)[1])


def road_from_address(address: str) -> str:
    """«ул. Никитская, 66, двор» → «ул. Никитская»."""
    return address.split(",")[0].strip()


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def match_street_by_name(streets: Sequence[Street], road: str | None) -> Street | None:
    if not road:
        return None
    full = normalize_street(road)
    core = street_core(road)
    for street in streets:
        names = [street.name, *(street.aliases or [])]
        if any(normalize_street(n) == full for n in names):
            return street
    if core:
        for street in streets:
            names = [street.name, *(street.aliases or [])]
            if any(street_core(n) == core for n in names):
                return street
    return None


def nearest_street(
    streets: Sequence[Street], lat: float, lon: float, radius_m: float = NEAREST_STREET_RADIUS_M
) -> Street | None:
    best: tuple[float, Street] | None = None
    for street in streets:
        d = haversine_m(lat, lon, street.lat, street.lon)
        if d <= radius_m and (best is None or d < best[0]):
            best = (d, street)
    return best[1] if best else None


async def detect_street(session: AsyncSession, road: str | None, lat: float, lon: float) -> Street | None:
    streets = (await session.execute(select(Street))).scalars().all()
    return match_street_by_name(streets, road) or nearest_street(streets, lat, lon)


async def find_assignment(
    session: AsyncSession, street_id: uuid.UUID | None, category_id: uuid.UUID
) -> StreetAssignment | None:
    """Сначала закрепление (улица, категория), иначе (улица, все категории)."""
    if street_id is None:
        return None
    rows = (
        (
            await session.execute(
                select(StreetAssignment).where(
                    StreetAssignment.street_id == street_id,
                    (StreetAssignment.category_id == category_id) | StreetAssignment.category_id.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    exact = [r for r in rows if r.category_id == category_id]
    if exact:
        return exact[0]
    return rows[0] if rows else None


async def contractor_load(session: AsyncSession, contractor_id: uuid.UUID) -> int:
    """Сколько заявок организации сейчас в работе: статусы ASSIGNED и IN_PROGRESS."""
    count = await session.scalar(
        select(func.count())
        .select_from(Request)
        .where(
            Request.contractor_id == contractor_id,
            Request.status.in_([Status.ASSIGNED, Status.IN_PROGRESS]),
        )
    )
    return int(count or 0)


async def contractor_loads(session: AsyncSession) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(Request.contractor_id, func.count())
        .where(
            Request.contractor_id.is_not(None),
            Request.status.in_([Status.ASSIGNED, Status.IN_PROGRESS]),
        )
        .group_by(Request.contractor_id)
    )
    return {cid: int(n) for cid, n in rows.all() if cid is not None}
