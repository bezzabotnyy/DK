"""Поиск TTF-шрифта с кириллицей для PDF и картинок-заглушек."""

from functools import lru_cache
from pathlib import Path

from app.core.config import get_settings

_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "C:/Windows/Fonts/DejaVuSans.ttf",
    "C:/Windows/Fonts/arial.ttf",
]

_BOLD_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "C:/Windows/Fonts/DejaVuSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
]


@lru_cache
def cyrillic_font() -> str | None:
    configured = get_settings().pdf_font_path
    for candidate in [configured, *_CANDIDATES]:
        if candidate and Path(candidate).is_file():
            return candidate
    return None


@lru_cache
def cyrillic_font_bold() -> str | None:
    for candidate in _BOLD_CANDIDATES:
        if Path(candidate).is_file():
            return candidate
    return cyrillic_font()
