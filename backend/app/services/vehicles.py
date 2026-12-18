"""Координаты уборочной техники (устав, критерий 2; SPEC §9).

Реестр техники (бортовой номер, тип, организация) хранится в таблице `vehicles`, а координаты
отдаёт источник телеметрии по идентификатору трекера. Сейчас подключён эмулятор ГЛОНАСС:
он без базы и фоновых задач вычисляет положение машин из текущего времени, поэтому все
пользователи видят одну и ту же картину. Настоящий источник подключается заменой
`get_vehicle_source()`, остальная система не меняется.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from math import cos, sin, tau
from typing import Protocol


@dataclass
class VehiclePosition:
    tracker_id: str
    status: str
    lat: float
    lon: float
    updated_at: datetime


class VehicleSource(Protocol):
    def list_positions(self) -> list[VehiclePosition]: ...


class NullVehicleSource:
    """Источник без техники: всегда пустой список."""

    def list_positions(self) -> list[VehiclePosition]:
        return []


# Отрезки улиц в центре Костромы (lat, lon). Номер отрезка = номер трекера EMU-01…EMU-10.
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

# Демо-парк: (бортовой номер, тип, трекер, организация). Машины ездят по улицам,
# закреплённым за своей организацией. Используется в seed и миграции 0002.
DEMO_FLEET: tuple[tuple[str, str, str, str], ...] = (
    ("ЧГ-01", "Снегоуборочная машина", "EMU-01", "ООО «Чистый город»"),
    ("ЧГ-02", "Пескоразбрасыватель", "EMU-02", "ООО «Чистый город»"),
    ("СД-01", "Дорожная щётка", "EMU-03", "ООО «СеверДорСтрой»"),
    ("СД-02", "Трактор с отвалом", "EMU-04", "ООО «СеверДорСтрой»"),
    ("ДС-01", "Комбинированная машина", "EMU-05", "МУП «Дорсервис»"),
    ("ДС-02", "Снегоуборочная машина", "EMU-06", "МУП «Дорсервис»"),
    ("ДС-03", "Пескоразбрасыватель", "EMU-07", "МУП «Дорсервис»"),
    ("ДС-04", "Дорожная щётка", "EMU-08", "МУП «Дорсервис»"),
    ("ЧГ-03", "Трактор с отвалом", "EMU-09", "ООО «Чистый город»"),
    ("СД-03", "Комбинированная машина", "EMU-10", "ООО «СеверДорСтрой»"),
)


class EmulatedVehicleSource:
    """Эмулятор ГЛОНАСС: машины ездят туда-обратно по своим отрезкам улиц."""

    def list_positions(self) -> list[VehiclePosition]:
        return self.positions_at(datetime.now(UTC))

    @staticmethod
    def positions_at(now: datetime) -> list[VehiclePosition]:
        timestamp = now.timestamp()
        positions: list[VehiclePosition] = []
        for i, ((a, b), (c, d)) in enumerate(_ROUTES):
            # Плавное замедление на концах отрезка, без скачка в начало.
            period = 204 + 12 * (i % 5)
            phase = ((timestamp + 31 * i) % period) / period
            fraction = (1 - cos(tau * phase)) / 2
            moving = abs(sin(tau * phase)) > 0.2
            positions.append(
                VehiclePosition(
                    tracker_id=f"EMU-{i + 1:02d}",
                    status="В работе" if moving else "Стоит",
                    lat=round(a + (c - a) * fraction, 7),
                    lon=round(b + (d - b) * fraction, 7),
                    updated_at=now,
                )
            )
        return positions


def get_vehicle_source() -> VehicleSource:
    # Флаг VEHICLES_ENABLED проверяет обработчик /api/arm/vehicles.
    return EmulatedVehicleSource()
