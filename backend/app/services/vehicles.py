"""Уборочная техника на карте — заглушка (SPEC §9, устав, критерий 2 — вне объёма версии).

Адаптер выделен, чтобы позже подключить эмулятор GPS или реальный ГЛОНАСС без переписывания системы.
"""

from dataclasses import dataclass
from datetime import datetime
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


def get_vehicle_source() -> VehicleSource:
    return NullVehicleSource()
