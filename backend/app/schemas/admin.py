import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import CategoryBrief, ContractorBrief, Email, RoleCode

# --- Уведомления ----------------------------------------------------------------------------


class NotificationOut(BaseModel):
    id: uuid.UUID
    kind: Literal["status_changed", "request_assigned", "executor_declined", "new_request"]
    title: str
    body: str
    link: str | None
    status: str | None
    request_number: str | None
    created_at: datetime
    read_at: datetime | None


class NotificationsOut(BaseModel):
    items: list[NotificationOut]
    total: int
    unread: int


class ReadIn(BaseModel):
    ids: list[uuid.UUID] | None = None
    all: bool = False


class UnreadOut(BaseModel):
    unread: int


# --- Исполнители и улицы --------------------------------------------------------------------


class ContractorOut(BaseModel):
    id: uuid.UUID
    name: str
    email: str | None
    phone: str | None
    is_active: bool
    load: int
    executors: int


class ContractorsOut(BaseModel):
    items: list[ContractorOut]
    total: int


class ContractorIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    email: Email | None = None
    phone: str | None = Field(default=None, max_length=32)
    is_active: bool = True


class ContractorPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    email: Email | None = None
    phone: str | None = Field(default=None, max_length=32)
    is_active: bool | None = None


class StreetOut(BaseModel):
    id: uuid.UUID
    name: str
    aliases: list[str]
    lat: float
    lon: float


class StreetsOut(BaseModel):
    items: list[StreetOut]
    total: int


class StreetBrief(BaseModel):
    id: uuid.UUID
    name: str


class StreetAssignmentOut(BaseModel):
    id: uuid.UUID
    street: StreetBrief
    category: CategoryBrief | None
    contractor: ContractorBrief
    auto_assign: bool


class StreetAssignmentsOut(BaseModel):
    items: list[StreetAssignmentOut]
    total: int


class StreetAssignmentIn(BaseModel):
    street_id: uuid.UUID
    category_id: uuid.UUID | None = None
    contractor_id: uuid.UUID
    auto_assign: bool = False


class StreetAssignmentPatch(BaseModel):
    contractor_id: uuid.UUID | None = None
    auto_assign: bool | None = None


# --- Админ ----------------------------------------------------------------------------------


class AdminUserOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone: str | None
    role: RoleCode
    contractor: ContractorBrief | None
    is_active: bool
    must_change_password: bool
    created_at: datetime
    last_login_at: datetime | None


class AdminUsersOut(BaseModel):
    items: list[AdminUserOut]
    total: int
    page: int
    page_size: int


class AdminUserCreate(BaseModel):
    email: Email
    full_name: str = Field(min_length=1, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    role: Literal["executor", "manager", "admin"]
    contractor_id: uuid.UUID | None = None
    password: str = Field(min_length=8, max_length=128)


class AdminUserPatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    role: Literal["executor", "manager", "admin"] | None = None
    contractor_id: uuid.UUID | None = None
    is_active: bool | None = None
    reset_password: str | None = Field(default=None, min_length=8, max_length=128)


class CategoryIn(BaseModel):
    code: str = Field(min_length=2, max_length=32, pattern=r"^[a-z][a-z0-9_]*$")
    name: str = Field(min_length=1, max_length=100)
    short_name: str = Field(min_length=1, max_length=100)
    default_title: str = Field(min_length=1, max_length=200)
    sla_hours: int = Field(ge=1, le=24 * 365)
    sort: int = 0
    is_active: bool = True


class CategoryPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    short_name: str | None = Field(default=None, min_length=1, max_length=100)
    default_title: str | None = Field(default=None, min_length=1, max_length=200)
    sla_hours: int | None = Field(default=None, ge=1, le=24 * 365)
    sort: int | None = None
    is_active: bool | None = None


class CityBBox(BaseModel):
    south: float = Field(ge=-90, le=90)
    west: float = Field(ge=-180, le=180)
    north: float = Field(ge=-90, le=90)
    east: float = Field(ge=-180, le=180)


class SettingsOut(BaseModel):
    assign_norm_minutes: int
    executor_seen_timeout_minutes: int
    max_requests_per_day: int
    done_visible_days: int
    city_bbox: CityBBox


class SettingsPatch(BaseModel):
    assign_norm_minutes: int | None = Field(default=None, ge=1, le=24 * 60)
    executor_seen_timeout_minutes: int | None = Field(default=None, ge=1, le=7 * 24 * 60)
    max_requests_per_day: int | None = Field(default=None, ge=1, le=1000)
    done_visible_days: int | None = Field(default=None, ge=0, le=365)
    city_bbox: CityBBox | None = None


# --- Отчёты ---------------------------------------------------------------------------------


class ReportSummary(BaseModel):
    total: int
    rejected: int
    done: int
    done_share: float | None
    in_work: int
    avg_assign_minutes: float | None
    avg_assign_label: str
    assign_norm_minutes: int
    assign_within_norm: bool | None
    avg_exec_minutes: float | None
    avg_exec_label: str
    overdue: int


class ReportCategoryRow(BaseModel):
    category_id: uuid.UUID
    name: str
    count: int


class ReportContractorRow(BaseModel):
    contractor_id: uuid.UUID
    name: str
    total: int
    done: int
    avg_exec_minutes: float | None
    avg_exec_label: str
    overdue: int


class ReportReasonRow(BaseModel):
    reason: str
    label: str
    count: int


class ReportOut(BaseModel):
    date_from: date
    date_to: date
    category_name: str | None
    contractor_name: str | None
    summary: ReportSummary
    by_category: list[ReportCategoryRow]
    by_contractor: list[ReportContractorRow]
    rejected_by_reason: list[ReportReasonRow]
