from enum import StrEnum


class Role(StrEnum):
    resident = "resident"
    executor = "executor"
    manager = "manager"
    admin = "admin"


STAFF_ROLES = (Role.manager, Role.admin)


class Status(StrEnum):
    NEW = "NEW"
    ASSIGNED = "ASSIGNED"
    IN_PROGRESS = "IN_PROGRESS"
    DONE = "DONE"
    REJECTED = "REJECTED"


STATUS_LABELS: dict[str, str] = {
    "NEW": "Новая",
    "ASSIGNED": "Назначена",
    "IN_PROGRESS": "В работе",
    "DONE": "Выполнена",
    "REJECTED": "Отклонена",
}


class RejectReason(StrEnum):
    duplicate = "duplicate"
    fake = "fake"
    out_of_city = "out_of_city"
    not_road = "not_road"
    other = "other"


REJECT_REASON_LABELS: dict[str, str] = {
    "duplicate": "Повтор другой заявки",
    "fake": "Ложная или шуточная заявка",
    "out_of_city": "Не в границах города",
    "not_road": "Не относится к дорогам",
    "other": "Другое",
}


class LocationSource(StrEnum):
    gps = "gps"
    map = "map"
    search = "search"


LOCATION_SOURCE_LABELS: dict[str, str] = {
    "gps": "по геопозиции телефона",
    "map": "отмечено на карте",
    "search": "найдено по адресу",
}


class PhotoKind(StrEnum):
    before = "before"
    after = "after"


class ActorKind(StrEnum):
    user = "user"
    system = "system"


class EventAction(StrEnum):
    created = "created"
    contractor_suggested = "contractor_suggested"
    verified = "verified"
    rejected = "rejected"
    assigned = "assigned"
    auto_assigned = "auto_assigned"
    reassigned = "reassigned"
    executor_seen = "executor_seen"
    started = "started"
    photo_added = "photo_added"
    completed = "completed"
    declined_by_executor = "declined_by_executor"
    category_changed = "category_changed"
    title_changed = "title_changed"
    pii_viewed = "pii_viewed"


class NotificationKind(StrEnum):
    status_changed = "status_changed"
    request_assigned = "request_assigned"
    executor_declined = "executor_declined"
    new_request = "new_request"


def sql_in(values: type[StrEnum]) -> str:
    """Список значений для CHECK-ограничения: 'a', 'b', 'c'."""
    return ", ".join(f"'{v.value}'" for v in values)
