import re
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

# Простая проверка e-mail. EmailStr не подходит: он отвергает служебные домены вроде .local,
# а демо-учётки используют @dk.local.
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _email(value: str) -> str:
    value = value.strip().lower()
    if len(value) > 254 or not _EMAIL_RE.match(value):
        raise ValueError("Некорректный e-mail")
    return value


Email = Annotated[str, AfterValidator(_email)]

StatusCode = Literal["NEW", "ASSIGNED", "IN_PROGRESS", "DONE", "REJECTED"]
RoleCode = Literal["resident", "executor", "manager", "admin"]


class ErrorOut(BaseModel):
    detail: str
    code: str


class OkOut(BaseModel):
    ok: bool = True


class CategoryBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    name: str
    short_name: str


class CategoryOut(CategoryBrief):
    default_title: str
    sla_hours: int
    sort: int
    is_active: bool


class ContractorBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str


class PhotoOut(BaseModel):
    id: uuid.UUID
    kind: Literal["before", "after"]
    created_at: datetime
    width: int
    height: int
    size: int
    url: str
    thumb_url: str


class Page(BaseModel):
    total: int
    page: int = 1
    page_size: int = Field(default=20)
