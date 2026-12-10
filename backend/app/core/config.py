from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Настройки окружения. Значения по умолчанию подходят для локальной разработки."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://dk:dk-local-password@localhost:5432/dk"
    test_database_url: str = "postgresql+asyncpg://dk:dk-local-password@localhost:5432/dk_test"

    jwt_secret: str = "change-me-in-production-please-32-bytes-min"
    jwt_algorithm: str = "HS256"
    access_token_ttl_minutes: int = 15
    refresh_token_ttl_days: int = 30
    cookie_secure: bool = False
    refresh_cookie_name: str = "dk_refresh"

    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:8080", "http://localhost:5173"]
    )
    public_base_url: str = "http://localhost:8080"
    upload_dir: Path = Path("./data/uploads")
    pd_policy_version: str = "2026-11"

    smtp_enabled: bool = False
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_from: str = "Дорожный Контроль <noreply@dk.local>"

    nominatim_enabled: bool = True
    nominatim_url: str = "https://nominatim.openstreetmap.org"
    geo_user_agent: str = "DorozhnyKontrol/0.1 (educational prototype)"
    geo_timeout_seconds: float = 4.0

    vehicles_enabled: bool = False
    rate_limit_enabled: bool = True
    pdf_font_path: str = ""
    # Запуск без Docker: путь к frontend/dist — бэкенд отдаст сайт сам (в Docker пусто, сайт отдаёт nginx)
    frontend_dist: str = ""
    log_level: str = "INFO"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
