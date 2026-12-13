"""Статусная машина заявки (SPEC §5). Единственное место, где меняется статус.

Каждое действие в одной транзакции: меняет заявку, пишет событие в журнал и создаёт уведомления.
Коммит делает вызывающий код (API) через mailer.commit(): так письма уходят только после фиксации.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, conflict, forbidden, unprocessable
from app.models import Category, Contractor, Photo, Request, RequestCounter, RequestEvent, User
from app.models.enums import (
    REJECT_REASON_LABELS,
    STATUS_LABELS,
    ActorKind,
    EventAction,
    PhotoKind,
    RejectReason,
    Role,
    Status,
)
from app.services import assignment, notifications
from app.services.photos import ProcessedImage, store_photo
from app.services.settings_store import load_settings
from app.services.timefmt import now_utc, to_msk


class State(StrEnum):
    """Состояние для таблицы переходов: NEW делится на «ждёт проверки» и «проверена»."""

    NEW_UNVERIFIED = "NEW_UNVERIFIED"
    NEW_VERIFIED = "NEW_VERIFIED"
    ASSIGNED = "ASSIGNED"
    IN_PROGRESS = "IN_PROGRESS"
    DONE = "DONE"
    REJECTED = "REJECTED"


class Action(StrEnum):
    verify = "verify"
    reject = "reject"
    assign = "assign"
    reassign = "reassign"
    start = "start"
    decline = "decline"
    complete = "complete"


TRANSITIONS: dict[Action, frozenset[State]] = {
    Action.verify: frozenset({State.NEW_UNVERIFIED}),
    Action.reject: frozenset({State.NEW_UNVERIFIED, State.NEW_VERIFIED, State.ASSIGNED}),
    Action.assign: frozenset({State.NEW_VERIFIED}),
    Action.reassign: frozenset({State.ASSIGNED, State.IN_PROGRESS}),
    Action.start: frozenset({State.ASSIGNED}),
    Action.decline: frozenset({State.ASSIGNED, State.IN_PROGRESS}),
    Action.complete: frozenset({State.IN_PROGRESS}),
}

ACTION_ROLES: dict[Action, frozenset[str]] = {
    Action.verify: frozenset({Role.manager, Role.admin}),
    Action.reject: frozenset({Role.manager, Role.admin}),
    Action.assign: frozenset({Role.manager, Role.admin}),
    Action.reassign: frozenset({Role.manager, Role.admin}),
    Action.start: frozenset({Role.executor}),
    Action.decline: frozenset({Role.executor}),
    Action.complete: frozenset({Role.executor}),
}

ACTION_LABELS: dict[Action, str] = {
    Action.verify: "Проверить",
    Action.reject: "Отклонить",
    Action.assign: "Назначить исполнителя",
    Action.reassign: "Переназначить",
    Action.start: "Взять в работу",
    Action.decline: "Отказаться",
    Action.complete: "Отметить выполненной",
}

TARGET: dict[Action, Status] = {
    Action.verify: Status.NEW,
    Action.reject: Status.REJECTED,
    Action.assign: Status.ASSIGNED,
    Action.reassign: Status.ASSIGNED,
    Action.start: Status.IN_PROGRESS,
    Action.decline: Status.NEW,
    Action.complete: Status.DONE,
}


def state_of(request: Request) -> State:
    if request.status == Status.NEW:
        return State.NEW_VERIFIED if request.verified_at else State.NEW_UNVERIFIED
    return State(request.status)


def is_allowed(request: Request, action: Action) -> bool:
    return state_of(request) in TRANSITIONS[action]


def allowed_actions(request: Request) -> list[Action]:
    return [a for a in Action if is_allowed(request, a)]


def _ensure(request: Request, action: Action, actor: User | None) -> None:
    if actor is not None and actor.role not in ACTION_ROLES[action]:
        raise forbidden()
    if not is_allowed(request, action):
        label = STATUS_LABELS.get(request.status, request.status)
        detail = f"Действие «{ACTION_LABELS[action]}» недоступно для заявки в статусе «{label}»"
        if action == Action.assign and state_of(request) == State.NEW_UNVERIFIED:
            detail = "Назначать исполнителя можно только после проверки заявки"
        raise conflict("invalid_transition", detail)


def _ensure_own_contractor(request: Request, actor: User) -> None:
    if actor.contractor_id is None or actor.contractor_id != request.contractor_id:
        raise AppError(404, "not_found", "Заявка не найдена")


def log_event(
    session: AsyncSession,
    request: Request,
    action: EventAction,
    *,
    actor: User | None,
    from_status: str | None = None,
    to_status: str | None = None,
    data: dict[str, Any] | None = None,
    at: datetime | None = None,
) -> RequestEvent:
    event = RequestEvent(
        request_id=request.id,
        actor_id=actor.id if actor else None,
        actor_kind=ActorKind.user if actor else ActorKind.system,
        action=action.value,
        from_status=from_status,
        to_status=to_status,
        data=data or {},
    )
    if at is not None:
        event.at = at
    session.add(event)
    return event


# --- Номер заявки ---------------------------------------------------------------------------


async def next_number(session: AsyncSession, year: int) -> str:
    """Номер «ГГГГ-NNNN» со своим счётчиком на каждый год. Строка счётчика блокируется FOR UPDATE."""
    await session.execute(
        pg_insert(RequestCounter)
        .values(year=year, last_value=0)
        .on_conflict_do_nothing(index_elements=["year"])
    )
    counter = (
        await session.execute(
            select(RequestCounter)
            .where(RequestCounter.year == year)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    counter.last_value += 1
    await session.flush()
    return f"{year}-{counter.last_value:04d}"


# --- Создание -------------------------------------------------------------------------------


@dataclass
class NewRequestData:
    category_id: uuid.UUID
    lat: float
    lon: float
    address: str
    address_note: str | None
    comment: str | None
    location_source: str
    pd_consent: bool
    submission_id: str | None = None


async def count_today(session: AsyncSession, author_id: uuid.UUID, now: datetime) -> int:
    day_start = to_msk(now).replace(hour=0, minute=0, second=0, microsecond=0)
    value = await session.scalar(
        select(func.count())
        .select_from(Request)
        .where(Request.author_id == author_id, Request.created_at >= day_start)
    )
    return int(value or 0)


async def create_request(
    session: AsyncSession,
    author: User,
    data: NewRequestData,
    photos: list[ProcessedImage],
) -> Request:
    if author.role != Role.resident:
        raise forbidden("Заявку может подать только житель")
    if not data.pd_consent:
        raise unprocessable(
            "consent_required", "Без согласия на обработку персональных данных заявку принять нельзя"
        )
    if not photos:
        raise unprocessable("photo_required", "Без фото заявку принять нельзя")

    # Сериализуем повторную доставку и проверку суточной квоты одного автора.
    await session.execute(select(User.id).where(User.id == author.id).with_for_update())
    request_id = uuid.uuid5(author.id, data.submission_id) if data.submission_id else uuid.uuid4()
    if data.submission_id:
        existing = await session.scalar(
            select(Request).where(Request.id == request_id, Request.author_id == author.id)
        )
        if existing is not None:
            return existing

    category = await session.get(Category, data.category_id)
    if category is None or not category.is_active:
        raise unprocessable("invalid_category", "Выберите категорию из списка")

    now = now_utc()
    settings = await load_settings(session)
    if await count_today(session, author.id, now) >= settings.max_requests_per_day:
        raise AppError(
            429,
            "daily_limit",
            f"За сутки можно подать не больше {settings.max_requests_per_day} заявок. Попробуйте завтра",
        )

    number = await next_number(session, to_msk(now).year)
    street = await assignment.detect_street(session, assignment.road_from_address(data.address))

    request = Request(
        id=request_id,
        number=number,
        author_id=author.id,
        category_id=category.id,
        title=category.default_title,
        comment=(data.comment or "").strip() or None,
        lat=data.lat,
        lon=data.lon,
        address=data.address.strip(),
        address_note=(data.address_note or "").strip() or None,
        street_id=street.id if street else None,
        location_source=data.location_source,
        status=Status.NEW,
        consent_at=now,
        source="bot",
        created_at=now,
        updated_at=now,
    )
    session.add(request)
    await session.flush()

    if author.pd_consent_at is None:
        author.pd_consent_at = now
        author.pd_policy_version = _policy_version()

    for processed in photos:
        session.add(
            store_photo(processed, request_id=request.id, kind=PhotoKind.before, uploaded_by=author.id)
        )

    log_event(
        session,
        request,
        EventAction.created,
        actor=author,
        to_status=Status.NEW,
        data={
            "photos": len(photos),
            "category": category.code,
            "in_city": settings.in_city(data.lat, data.lon),
        },
    )

    rule = await assignment.find_assignment(session, request.street_id, category.id)
    if rule is not None:
        contractor = await session.get(Contractor, rule.contractor_id)
        if contractor is not None and contractor.is_active:
            request.suggested_contractor_id = contractor.id
            log_event(
                session,
                request,
                EventAction.contractor_suggested,
                actor=None,
                data={
                    "contractor_id": str(contractor.id),
                    "contractor_name": contractor.name,
                    "street": street.name if street else None,
                    "auto_assign": rule.auto_assign,
                },
            )

    await notifications.on_created(session, request, category)
    await session.flush()
    return request


def _policy_version() -> str:
    from app.core.config import get_settings

    return get_settings().pd_policy_version


# --- Действия менеджера ---------------------------------------------------------------------


async def verify(session: AsyncSession, request: Request, actor: User) -> Request:
    _ensure(request, Action.verify, actor)
    now = now_utc()
    request.verified_at = now
    request.verified_by = actor.id
    log_event(
        session, request, EventAction.verified, actor=actor, from_status=Status.NEW, to_status=Status.NEW
    )
    await notifications.on_verified(session, request)

    # Автоназначение, если закрепление улицы разрешает его
    rule = await assignment.find_assignment(session, request.street_id, request.category_id)
    if rule is not None:
        contractor = await session.get(Contractor, rule.contractor_id)
        if contractor is not None and contractor.is_active:
            request.suggested_contractor_id = contractor.id
            if rule.auto_assign:
                await _assign(session, request, contractor, actor=None, action=EventAction.auto_assigned)
    await session.flush()
    return request


async def reject(
    session: AsyncSession, request: Request, actor: User, reason: str, comment: str | None
) -> Request:
    _ensure(request, Action.reject, actor)
    if reason not in RejectReason.__members__:
        raise unprocessable("invalid_reason", "Укажите причину отклонения")
    comment = (comment or "").strip() or None
    if reason == RejectReason.other and not comment:
        raise unprocessable("comment_required", "Для причины «Другое» нужен комментарий")
    previous = request.status
    request.status = Status.REJECTED
    request.rejected_at = now_utc()
    request.reject_reason = reason
    request.reject_comment = comment
    log_event(
        session,
        request,
        EventAction.rejected,
        actor=actor,
        from_status=previous,
        to_status=Status.REJECTED,
        data={"reason": reason, "reason_label": REJECT_REASON_LABELS[reason], "comment": comment},
    )
    await notifications.on_rejected(session, request)
    await session.flush()
    return request


async def assign(session: AsyncSession, request: Request, actor: User, contractor_id: uuid.UUID) -> Request:
    """Назначение (NEW проверенная) или переназначение (ASSIGNED / IN_PROGRESS)."""
    action = (
        Action.assign if state_of(request) in (State.NEW_UNVERIFIED, State.NEW_VERIFIED) else Action.reassign
    )
    _ensure(request, action, actor)
    contractor = await session.get(Contractor, contractor_id)
    if contractor is None or not contractor.is_active:
        raise unprocessable("invalid_contractor", "Исполнитель не найден или неактивен")
    if action == Action.reassign and request.contractor_id == contractor.id:
        raise conflict("same_contractor", "Заявка уже назначена этому исполнителю")
    event = EventAction.assigned if action == Action.assign else EventAction.reassigned
    await _assign(session, request, contractor, actor=actor, action=event)
    await session.flush()
    return request


async def _assign(
    session: AsyncSession,
    request: Request,
    contractor: Contractor,
    *,
    actor: User | None,
    action: EventAction,
) -> None:
    now = now_utc()
    previous_status = request.status
    previous_contractor_id = request.contractor_id
    request.status = Status.ASSIGNED
    request.contractor_id = contractor.id
    request.assigned_at = now
    if request.first_assigned_at is None:
        request.first_assigned_at = now
    request.executor_seen_at = None
    request.started_at = None
    data: dict[str, Any] = {"contractor_id": str(contractor.id), "contractor_name": contractor.name}
    if previous_contractor_id is not None:
        previous = await session.get(Contractor, previous_contractor_id)
        data["previous_contractor_id"] = str(previous_contractor_id)
        data["previous_contractor_name"] = previous.name if previous else None
    log_event(
        session,
        request,
        action,
        actor=actor,
        from_status=previous_status,
        to_status=Status.ASSIGNED,
        data=data,
    )
    category = await session.get(Category, request.category_id)
    assert category is not None
    await notifications.on_assigned(session, request, contractor, category)


async def change_details(
    session: AsyncSession,
    request: Request,
    actor: User,
    *,
    category_id: uuid.UUID | None = None,
    title: str | None = None,
) -> Request:
    if actor.role not in (Role.manager, Role.admin):
        raise forbidden()
    if category_id is not None and category_id != request.category_id:
        if request.status in (Status.DONE, Status.REJECTED):
            raise conflict("invalid_transition", "Категорию закрытой заявки менять нельзя")
        new_category = await session.get(Category, category_id)
        if new_category is None or not new_category.is_active:
            raise unprocessable("invalid_category", "Категория не найдена")
        old_category = await session.get(Category, request.category_id)
        assert old_category is not None
        if request.title == old_category.default_title and title is None:
            request.title = new_category.default_title
        request.category_id = new_category.id
        log_event(
            session,
            request,
            EventAction.category_changed,
            actor=actor,
            data={"from": old_category.name, "to": new_category.name},
        )
        if request.status == Status.NEW:
            rule = await assignment.find_assignment(session, request.street_id, new_category.id)
            request.suggested_contractor_id = rule.contractor_id if rule else None
    if title is not None:
        title = title.strip()
        if not title:
            raise unprocessable("invalid_title", "Название не может быть пустым")
        if title != request.title:
            log_event(
                session,
                request,
                EventAction.title_changed,
                actor=actor,
                data={"from": request.title, "to": title},
            )
            request.title = title
    await session.flush()
    return request


async def reveal_phone(session: AsyncSession, request: Request, actor: User) -> str | None:
    if actor.role not in (Role.manager, Role.admin):
        raise forbidden()
    author = await session.get(User, request.author_id)
    log_event(session, request, EventAction.pii_viewed, actor=actor, data={"field": "phone"})
    await session.flush()
    return author.phone if author else None


# --- Действия исполнителя -------------------------------------------------------------------


async def mark_seen(session: AsyncSession, request: Request, actor: User) -> bool:
    _ensure_own_contractor(request, actor)
    if request.executor_seen_at is None and request.status in (Status.ASSIGNED, Status.IN_PROGRESS):
        request.executor_seen_at = now_utc()
        log_event(session, request, EventAction.executor_seen, actor=actor)
        await session.flush()
        return True
    return False


async def start(session: AsyncSession, request: Request, actor: User) -> Request:
    if actor.role == Role.executor:
        _ensure_own_contractor(request, actor)
    _ensure(request, Action.start, actor)
    now = now_utc()
    request.status = Status.IN_PROGRESS
    request.started_at = now
    if request.executor_seen_at is None:
        request.executor_seen_at = now
    log_event(
        session,
        request,
        EventAction.started,
        actor=actor,
        from_status=Status.ASSIGNED,
        to_status=Status.IN_PROGRESS,
    )
    await notifications.on_started(session, request)
    await session.flush()
    return request


async def decline(session: AsyncSession, request: Request, actor: User, comment: str) -> Request:
    if actor.role == Role.executor:
        _ensure_own_contractor(request, actor)
    _ensure(request, Action.decline, actor)
    comment = (comment or "").strip()
    if not comment:
        raise unprocessable("comment_required", "Напишите, почему не получается выполнить заявку")
    contractor = await session.get(Contractor, request.contractor_id) if request.contractor_id else None
    previous = request.status
    request.status = Status.NEW
    request.contractor_id = None
    request.executor_seen_at = None
    request.started_at = None
    log_event(
        session,
        request,
        EventAction.declined_by_executor,
        actor=actor,
        from_status=previous,
        to_status=Status.NEW,
        data={
            "comment": comment,
            "contractor_id": str(contractor.id) if contractor else None,
            "contractor_name": contractor.name if contractor else None,
        },
    )
    if contractor is not None:
        await notifications.on_declined(session, request, contractor, comment)
    await session.flush()
    return request


async def add_photo(
    session: AsyncSession, request: Request, actor: User, kind: str, processed: ProcessedImage
) -> Photo:
    if actor.role == Role.executor:
        _ensure_own_contractor(request, actor)
        if request.status not in (Status.ASSIGNED, Status.IN_PROGRESS):
            raise conflict("invalid_transition", "Фото можно добавить только к заявке в работе")
    if kind not in (PhotoKind.before, PhotoKind.after):
        raise unprocessable("invalid_kind", "Тип фото: before или after")
    count = await session.scalar(
        select(func.count()).select_from(Photo).where(Photo.request_id == request.id, Photo.kind == kind)
    )
    if int(count or 0) >= 10:
        raise unprocessable("too_many_photos", "Слишком много фото этого типа")
    photo = store_photo(processed, request_id=request.id, kind=kind, uploaded_by=actor.id)
    session.add(photo)
    await session.flush()
    log_event(
        session, request, EventAction.photo_added, actor=actor, data={"kind": kind, "photo_id": str(photo.id)}
    )
    await session.flush()
    return photo


async def complete(session: AsyncSession, request: Request, actor: User) -> Request:
    if actor.role == Role.executor:
        _ensure_own_contractor(request, actor)
    _ensure(request, Action.complete, actor)
    after_count = await session.scalar(
        select(func.count())
        .select_from(Photo)
        .where(Photo.request_id == request.id, Photo.kind == PhotoKind.after)
    )
    if not after_count:
        raise conflict("after_photo_required", "Сначала приложите фото «После»")
    request.status = Status.DONE
    request.done_at = now_utc()
    log_event(
        session,
        request,
        EventAction.completed,
        actor=actor,
        from_status=Status.IN_PROGRESS,
        to_status=Status.DONE,
    )
    await notifications.on_completed(session, request)
    await session.flush()
    return request
