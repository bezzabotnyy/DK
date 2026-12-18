import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import CategoryBrief, ContractorBrief, PhotoOut, StatusCode

# --- Публичное ------------------------------------------------------------------------------


class PublicMapItem(BaseModel):
    """Заявка на публичной карте. Никаких ПД: ни автора, ни фото, ни комментария."""

    number: str
    title: str
    category: CategoryBrief
    status: StatusCode
    lat: float
    lon: float
    address: str
    contractor_name: str | None
    status_since: datetime


class PublicMapOut(BaseModel):
    items: list[PublicMapItem]
    total: int


class NearbyItem(PublicMapItem):
    distance_m: int


class NearbyOut(BaseModel):
    items: list[NearbyItem]
    total: int
    updated_at: datetime


class PublicStatusOut(BaseModel):
    number: str
    category: str
    status: StatusCode
    status_label: str
    verified: bool
    created_at: datetime
    status_since: datetime


class VehicleOut(BaseModel):
    id: uuid.UUID
    code: str = Field(description="Бортовой номер")
    kind: str = Field(description="Тип техники")
    status: str = Field(description="Состояние по данным трекера")
    lat: float
    lon: float
    updated_at: datetime
    contractor: ContractorBrief | None


class VehiclesOut(BaseModel):
    enabled: bool = Field(description="false, если техника выключена (VEHICLES_ENABLED)")
    items: list[VehicleOut]


class GeoResultOut(BaseModel):
    label: str
    lat: float
    lon: float
    road: str | None
    house_number: str | None
    source: Literal["nominatim", "offline"]
    approximate: bool
    in_city: bool


class GeoSearchOut(BaseModel):
    items: list[GeoResultOut]


# --- Житель ---------------------------------------------------------------------------------


class CreatedOut(BaseModel):
    number: str
    status: StatusCode


class MyCounts(BaseModel):
    all: int
    new: int
    in_progress: int
    done: int
    rejected: int


class MyRequestItem(BaseModel):
    number: str
    title: str
    category: CategoryBrief
    status: StatusCode
    verified: bool
    created_at: datetime
    address: str
    address_note: str | None
    thumb_url: str | None


class MyRequestsOut(BaseModel):
    items: list[MyRequestItem]
    total: int
    page: int
    page_size: int
    counts: MyCounts


class MyRequestDetail(BaseModel):
    number: str
    title: str
    category: CategoryBrief
    status: StatusCode
    created_at: datetime
    verified_at: datetime | None
    assigned_at: datetime | None
    first_assigned_at: datetime | None
    started_at: datetime | None
    done_at: datetime | None
    rejected_at: datetime | None
    reject_reason: str | None
    reject_reason_label: str | None
    reject_comment: str | None
    address: str
    address_note: str | None
    comment: str | None
    lat: float
    lon: float
    contractor_name: str | None
    photos_before: list[PhotoOut]
    photos_after: list[PhotoOut]
    on_public_map: bool
    notify_in_bot: bool


# --- АРМ ------------------------------------------------------------------------------------


class ArmCounts(BaseModel):
    all: int
    new: int
    assigned: int
    in_progress: int
    done: int
    rejected: int
    unverified: int
    unseen: int


class ArmListItem(BaseModel):
    number: str
    created_at: datetime
    title: str
    category: CategoryBrief
    address: str
    status: StatusCode
    verified: bool
    contractor: ContractorBrief | None
    suggested_contractor: ContractorBrief | None
    waiting_minutes: int | None
    waiting_label: str | None
    waiting_overdue: bool
    unseen_by_executor: bool
    sla_overdue: bool
    lat: float
    lon: float


class ArmListOut(BaseModel):
    items: list[ArmListItem]
    total: int
    page: int
    page_size: int
    counts: ArmCounts


class ArmMapItem(BaseModel):
    number: str
    title: str
    category: CategoryBrief
    status: StatusCode
    verified: bool
    lat: float
    lon: float
    address: str
    contractor_name: str | None
    created_at: datetime


class ArmMapOut(BaseModel):
    items: list[ArmMapItem]
    total: int


class ResidentInfo(BaseModel):
    full_name: str
    phone_masked: str | None
    has_phone: bool
    registered_at: datetime | None = Field(description="Когда житель зарегистрировался на портале")


class EventOut(BaseModel):
    id: int
    at: datetime
    action: str
    text: str
    actor_kind: Literal["user", "system"]
    actor_name: str | None
    actor_role: str | None
    from_status: str | None
    to_status: str | None
    data: dict[str, Any]


class SuggestionOut(BaseModel):
    contractor: ContractorBrief
    street_name: str | None
    category_name: str
    by_category: bool
    auto_assign: bool
    load: int


class CurrentContractorOut(BaseModel):
    id: uuid.UUID
    name: str
    load: int


class ArmDetail(BaseModel):
    number: str
    title: str
    category: CategoryBrief
    status: StatusCode
    verified: bool
    verified_at: datetime | None
    verified_by_name: str | None
    created_at: datetime
    assigned_at: datetime | None
    first_assigned_at: datetime | None
    executor_seen_at: datetime | None
    started_at: datetime | None
    done_at: datetime | None
    rejected_at: datetime | None
    reject_reason: str | None
    reject_reason_label: str | None
    reject_comment: str | None
    address: str
    address_note: str | None
    comment: str | None
    lat: float
    lon: float
    location_source: Literal["gps", "map", "search"]
    location_source_label: str
    in_city: bool
    source: str
    consent_at: datetime
    resident: ResidentInfo
    street_name: str | None
    suggestion: SuggestionOut | None
    contractor: CurrentContractorOut | None
    photos_before: list[PhotoOut]
    photos_after: list[PhotoOut]
    events: list[EventOut]
    waiting_minutes: int | None
    waiting_label: str | None
    waiting_overdue: bool
    assign_norm_minutes: int
    unseen_by_executor: bool
    sla_overdue: bool
    sla_hours: int
    allowed_actions: list[str]


class RejectIn(BaseModel):
    reason: Literal["duplicate", "fake", "out_of_city", "not_road", "other"]
    comment: str | None = Field(default=None, max_length=1000)


class AssignIn(BaseModel):
    contractor_id: uuid.UUID


class ArmPatchIn(BaseModel):
    category_id: uuid.UUID | None = None
    title: str | None = Field(default=None, max_length=200)


class PhoneOut(BaseModel):
    phone: str | None


# --- Исполнитель ----------------------------------------------------------------------------


class ExecutorCounts(BaseModel):
    assigned: int
    in_progress: int
    done: int


class ExecutorItem(BaseModel):
    number: str
    title: str
    category: CategoryBrief
    status: StatusCode
    address: str
    address_note: str | None
    comment: str | None
    lat: float
    lon: float
    created_at: datetime
    assigned_at: datetime | None
    executor_seen_at: datetime | None
    started_at: datetime | None
    done_at: datetime | None
    photos_before: list[PhotoOut]
    photos_after: list[PhotoOut]


class ExecutorListOut(BaseModel):
    items: list[ExecutorItem]
    total: int
    counts: ExecutorCounts
    contractor: ContractorBrief


class DeclineIn(BaseModel):
    comment: str = Field(min_length=1, max_length=1000)
