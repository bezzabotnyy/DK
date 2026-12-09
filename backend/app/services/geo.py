"""Геокодер: прокси к Nominatim с офлайн-фолбэком по справочнику улиц (SPEC §8)."""

import asyncio
import logging
import re
import time
from collections import OrderedDict
from dataclasses import asdict, dataclass
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import Street
from app.services.assignment import haversine_m, match_street_by_name, street_core
from app.services.settings_store import load_settings

log = logging.getLogger("app.geo")


@dataclass
class GeoResult:
    label: str
    lat: float
    lon: float
    road: str | None
    house_number: str | None
    source: str  # nominatim | offline
    approximate: bool = False

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


class _Cache:
    def __init__(self, size: int = 512, ttl: float = 24 * 3600):
        self.size = size
        self.ttl = ttl
        self._data: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    def get(self, key: str) -> Any | None:
        item = self._data.get(key)
        if item is None:
            return None
        ts, value = item
        if time.monotonic() - ts > self.ttl:
            self._data.pop(key, None)
            return None
        self._data.move_to_end(key)
        return value

    def put(self, key: str, value: Any) -> None:
        self._data[key] = (time.monotonic(), value)
        self._data.move_to_end(key)
        while len(self._data) > self.size:
            self._data.popitem(last=False)

    def clear(self) -> None:
        self._data.clear()


class NominatimClient:
    """Не чаще 1 запроса в секунду (политика использования Nominatim), с кэшем в памяти."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._last_call = 0.0
        self.cache = _Cache()

    async def get(self, path: str, params: dict[str, Any]) -> Any:
        settings = get_settings()
        key = path + "?" + "&".join(f"{k}={params[k]}" for k in sorted(params))
        cached = self.cache.get(key)
        if cached is not None:
            return cached
        async with self._lock:
            wait = 1.0 - (time.monotonic() - self._last_call)
            if wait > 0:
                await asyncio.sleep(wait)
            try:
                async with httpx.AsyncClient(timeout=settings.geo_timeout_seconds) as client:
                    response = await client.get(
                        settings.nominatim_url.rstrip("/") + path,
                        params=params,
                        headers={"User-Agent": settings.geo_user_agent, "Accept-Language": "ru"},
                    )
                    response.raise_for_status()
                    data = response.json()
            finally:
                self._last_call = time.monotonic()
        self.cache.put(key, data)
        return data


nominatim = NominatimClient()


def format_road(road: str | None) -> str | None:
    """«Советская улица» → «ул. Советская»; остальные типы оставляем как есть."""
    if not road:
        return None
    road = road.strip()
    m = re.fullmatch(r"(.+?)\s+улица", road, flags=re.IGNORECASE)
    if m:
        return f"ул. {m.group(1)}"
    m = re.fullmatch(r"улица\s+(.+)", road, flags=re.IGNORECASE)
    if m:
        return f"ул. {m.group(1)}"
    return road


def _label(road: str | None, house: str | None, fallback: str) -> str:
    if road and house:
        return f"{road}, {house}"
    return road or fallback


async def _streets(session: AsyncSession) -> list[Street]:
    return list((await session.execute(select(Street).order_by(Street.name))).scalars().all())


def _canonical(streets: list[Street], road: str | None) -> str | None:
    street = match_street_by_name(streets, road)
    return street.name if street else road


async def reverse(session: AsyncSession, lat: float, lon: float) -> GeoResult:
    settings = get_settings()
    streets = await _streets(session)
    if settings.nominatim_enabled:
        try:
            data = await nominatim.get(
                "/reverse",
                {
                    "format": "jsonv2",
                    "lat": f"{lat:.6f}",
                    "lon": f"{lon:.6f}",
                    "zoom": 18,
                    "addressdetails": 1,
                },
            )
            address = data.get("address") or {}
            road = _canonical(streets, format_road(address.get("road") or address.get("pedestrian")))
            house = address.get("house_number")
            if road:
                return GeoResult(
                    label=_label(road, house, road),
                    lat=lat,
                    lon=lon,
                    road=road,
                    house_number=house,
                    source="nominatim",
                )
        except Exception as exc:  # сеть недоступна, лимит, неожиданный ответ — работаем офлайн
            log.warning(
                "nominatim reverse failed, using offline fallback", extra={"error": type(exc).__name__}
            )
    return _offline_reverse(streets, lat, lon)


def _offline_reverse(streets: list[Street], lat: float, lon: float) -> GeoResult:
    if not streets:
        return GeoResult(
            label=f"{lat:.5f}, {lon:.5f}",
            lat=lat,
            lon=lon,
            road=None,
            house_number=None,
            source="offline",
            approximate=True,
        )
    nearest = min(streets, key=lambda s: haversine_m(lat, lon, s.lat, s.lon))
    return GeoResult(
        label=nearest.name,
        lat=lat,
        lon=lon,
        road=nearest.name,
        house_number=None,
        source="offline",
        approximate=True,
    )


_HOUSE_RE = re.compile(r"\b(\d+[а-яА-Яa-zA-Z]?(?:/\d+)?)\b")


async def search(session: AsyncSession, query: str, limit: int = 5) -> list[GeoResult]:
    query = query.strip()
    if len(query) < 2:
        return []
    settings = get_settings()
    streets = await _streets(session)
    app_settings = await load_settings(session)
    if settings.nominatim_enabled:
        bbox = app_settings.city_bbox
        try:
            data = await nominatim.get(
                "/search",
                {
                    "format": "jsonv2",
                    "q": f"{query}, Кострома",
                    "viewbox": f"{bbox['west']},{bbox['north']},{bbox['east']},{bbox['south']}",
                    "bounded": 1,
                    "addressdetails": 1,
                    "limit": limit,
                },
            )
            results: list[GeoResult] = []
            for item in data or []:
                address = item.get("address") or {}
                road = _canonical(streets, format_road(address.get("road") or address.get("pedestrian")))
                house = address.get("house_number")
                fallback = ", ".join(str(item.get("display_name", "")).split(", ")[:2])
                results.append(
                    GeoResult(
                        label=_label(road, house, fallback),
                        lat=float(item["lat"]),
                        lon=float(item["lon"]),
                        road=road,
                        house_number=house,
                        source="nominatim",
                    )
                )
            if results:
                return results
        except Exception as exc:
            log.warning(
                "nominatim search failed, using offline fallback", extra={"error": type(exc).__name__}
            )
    return _offline_search(streets, query, limit)


def _offline_search(streets: list[Street], query: str, limit: int) -> list[GeoResult]:
    house_match = _HOUSE_RE.search(query)
    house = house_match.group(1) if house_match else None
    text = _HOUSE_RE.sub(" ", query).strip(" ,")
    needle = street_core(text) or text.lower()
    results: list[GeoResult] = []
    for street in streets:
        names = [street.name, *(street.aliases or [])]
        if any(needle and needle in street_core(n) for n in names) or any(
            needle and needle in n.lower() for n in names
        ):
            results.append(
                GeoResult(
                    label=_label(street.name, house, street.name),
                    lat=street.lat,
                    lon=street.lon,
                    road=street.name,
                    house_number=house,
                    source="offline",
                    approximate=True,
                )
            )
        if len(results) >= limit:
            break
    return results
