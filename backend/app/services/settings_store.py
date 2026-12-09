from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Setting

# Рамка Костромы с небольшим запасом (south, west, north, east)
KOSTROMA_BBOX = {"south": 57.68, "west": 40.78, "north": 57.86, "east": 41.12}
KOSTROMA_CENTER = (57.7677, 40.9264)

DEFAULTS: dict[str, Any] = {
    "assign_norm_minutes": 15,
    "executor_seen_timeout_minutes": 60,
    "max_requests_per_day": 10,
    "done_visible_days": 7,
    "city_bbox": KOSTROMA_BBOX,
}

LABELS: dict[str, str] = {
    "assign_norm_minutes": "Норматив назначения исполнителя, мин",
    "executor_seen_timeout_minutes": "Через сколько минут показывать «не открыта исполнителем»",
    "max_requests_per_day": "Лимит заявок одного жителя в сутки",
    "done_visible_days": "Сколько дней выполненная заявка видна на публичной карте",
    "city_bbox": "Рамка города (юг, запад, север, восток)",
}


class AppSettings:
    def __init__(self, values: dict[str, Any]):
        self.values = values

    @property
    def assign_norm_minutes(self) -> int:
        return int(self.values["assign_norm_minutes"])

    @property
    def executor_seen_timeout_minutes(self) -> int:
        return int(self.values["executor_seen_timeout_minutes"])

    @property
    def max_requests_per_day(self) -> int:
        return int(self.values["max_requests_per_day"])

    @property
    def done_visible_days(self) -> int:
        return int(self.values["done_visible_days"])

    @property
    def city_bbox(self) -> dict[str, float]:
        return {k: float(v) for k, v in dict(self.values["city_bbox"]).items()}

    def in_city(self, lat: float, lon: float) -> bool:
        b = self.city_bbox
        return b["south"] <= lat <= b["north"] and b["west"] <= lon <= b["east"]


async def load_settings(session: AsyncSession) -> AppSettings:
    values = dict(DEFAULTS)
    rows = (await session.execute(select(Setting))).scalars().all()
    for row in rows:
        if row.key in DEFAULTS:
            values[row.key] = row.value
    return AppSettings(values)


async def save_settings(session: AsyncSession, changes: dict[str, Any]) -> AppSettings:
    for key, value in changes.items():
        if key not in DEFAULTS or value is None:
            continue
        row = await session.get(Setting, key)
        if row is None:
            session.add(Setting(key=key, value=value))
        else:
            row.value = value
    await session.flush()
    return await load_settings(session)
