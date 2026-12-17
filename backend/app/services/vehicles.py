"""Учебный эмулятор координат. Настоящая телеметрия не используется."""

from dataclasses import dataclass
from datetime import UTC, datetime
from math import cos, tau
from typing import Protocol


@dataclass
class VehiclePosition:
    id: str
    type: str
    status: str
    lat: float
    lon: float
    updated_at: datetime


class VehicleSource(Protocol):
    def list_positions(self, bbox: tuple[float, float, float, float] | None) -> list[VehiclePosition]:
        """bbox = (south, west, north, east)."""
        ...


class NullVehicleSource:
    """Источник без техники: всегда пустой список."""

    def list_positions(self, bbox: tuple[float, float, float, float] | None) -> list[VehiclePosition]:
        return []


# Приблизительные отрезки улиц в центре Костромы. Координаты в порядке lat, lon.
_ROUTES = (
    ((57.774337, 40.908118), (57.770401, 40.917216)),
    ((57.770401, 40.919705), (57.772415, 40.929576)),
    ((57.773925, 40.931207), (57.777861, 40.934468)),
    ((57.77301, 40.937644), (57.777861, 40.948287)),
    ((57.769165, 40.93567), (57.770996, 40.947686)),
    ((57.771728, 40.950776), (57.773605, 40.963136)),
    ((57.770904, 40.950604), (57.764541, 40.951377)),
    ((57.764495, 40.937558), (57.762115, 40.948802)),
    ((57.762847, 40.932236), (57.758589, 40.942107)),
    ((57.765228, 40.923138), (57.7677, 40.928288)),
)

_KINDS = (
    ("Снегоуборочная машина", "Убирает снег"),
    ("Пескоразбрасыватель", "Обрабатывает дорогу"),
    ("Дорожная щётка", "Очищает покрытие"),
    ("Трактор с отвалом", "Расчищает проезд"),
    ("Комбинированная машина", "Следует к месту работ"),
)


class DemoVehicleSource:
    """Общий ход демо для всех клиентов без записи в базу и фоновых задач."""

    def list_positions(
        self, bbox: tuple[float, float, float, float] | None = None
    ) -> list[VehiclePosition]:
        return self.positions_at(datetime.now(UTC), bbox)

    @staticmethod
    def positions_at(
        now: datetime, bbox: tuple[float, float, float, float] | None = None
    ) -> list[VehiclePosition]:
        timestamp = now.timestamp()
        positions: list[VehiclePosition] = []
        for i, ((a, b), (c, d)) in enumerate(_ROUTES):
            # Плавное замедление на концах маршрута, без скачка в начало.
            period = 204 + 12 * (i % 5)
            phase = ((timestamp + 31 * i) % period) / period
            fraction = (1 - cos(tau * phase)) / 2
            lat = round(a + (c - a) * fraction, 7)
            lon = round(b + (d - b) * fraction, 7)
            if bbox is not None:
                south, west, north, east = bbox
                if not (south <= lat <= north and west <= lon <= east):
                    continue
            kind, status = _KINDS[i % len(_KINDS)]
            positions.append(
                VehiclePosition(
                    id=f"DEMO-{i + 1:02d}", type=kind, status=status,
                    lat=lat, lon=lon, updated_at=now,
                )
            )
        return positions


def get_vehicle_source() -> VehicleSource:
    # Флаг VEHICLES_ENABLED проверяет обработчик /api/public/vehicles.
    return DemoVehicleSource()
