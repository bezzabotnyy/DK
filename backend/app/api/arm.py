"""АРМ менеджера и администратора: реестр, карточка, проверка, назначение, карта, исполнители и улицы."""

import uuid
from datetime import date, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import and_, case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.api.common import (
    category_brief,
    event_text,
    get_request,
    mask_phone,
    reject_label,
    sla_overdue,
    split_photos,
    unseen_by_executor,
    waiting,
)
from app.core.config import get_settings
from app.core.deps import require_admin, require_staff
from app.core.errors import AppError
from app.db.session import get_session
from app.models import (
    Category,
    Contractor,
    Request,
    RequestEvent,
    Street,
    StreetAssignment,
    User,
    Vehicle,
)
from app.models.enums import LOCATION_SOURCE_LABELS, STATUS_LABELS, Role, Status
from app.schemas.admin import (
    ContractorIn,
    ContractorOut,
    ContractorPatch,
    ContractorsOut,
    StreetAssignmentIn,
    StreetAssignmentOut,
    StreetAssignmentPatch,
    StreetAssignmentsOut,
    StreetBrief,
    StreetOut,
    StreetsOut,
)
from app.schemas.common import ContractorBrief, OkOut
from app.schemas.requests import (
    ArmCounts,
    ArmDetail,
    ArmListItem,
    ArmListOut,
    ArmMapItem,
    ArmMapOut,
    ArmPatchIn,
    AssignIn,
    CurrentContractorOut,
    EventOut,
    PhoneOut,
    RejectIn,
    ResidentInfo,
    SuggestionOut,
    VehicleOut,
    VehiclesOut,
)
from app.services import assignment, request_flow
from app.services.exports import registry_xlsx
from app.services.mailer import commit
from app.services.reports import status_text
from app.services.settings_store import load_settings
from app.services.timefmt import MSK, format_dt, now_utc
from app.services.vehicles import get_vehicle_source

router = APIRouter(prefix="/arm", tags=["arm"], dependencies=[Depends(require_staff)])

TabStatus = Literal["new", "assigned", "in_progress", "done", "rejected"]
Period = Literal["today", "7d", "30d", "custom"]
SortKey = Literal["created_desc", "created_asc", "number_desc", "number_asc"]

_TAB_STATUS: dict[str, Status] = {
    "new": Status.NEW,
    "assigned": Status.ASSIGNED,
    "in_progress": Status.IN_PROGRESS,
    "done": Status.DONE,
    "rejected": Status.REJECTED,
}


def _period_bounds(
    period: Period | None, date_from: date | None, date_to: date | None, now: datetime
) -> tuple[datetime | None, datetime | None]:
    today = now.astimezone(MSK).replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "today":
        return today, None
    if period == "7d":
        return today - timedelta(days=6), None
    if period == "30d":
        return today - timedelta(days=29), None
    if period == "custom":
        start = datetime(date_from.year, date_from.month, date_from.day, tzinfo=MSK) if date_from else None
        end = None
        if date_to:
            nxt = date_to + timedelta(days=1)
            end = datetime(nxt.year, nxt.month, nxt.day, tzinfo=MSK)
        return start, end
    return None, None


def _filtered(
    *,
    category_id: uuid.UUID | None,
    contractor_id: uuid.UUID | None,
    period: Period | None,
    date_from: date | None,
    date_to: date | None,
    number: str | None,
    verified: bool | None,
    now: datetime,
) -> list[Any]:
    conditions: list[Any] = []
    if category_id:
        conditions.append(Request.category_id == category_id)
    if contractor_id:
        conditions.append(
            (Request.contractor_id == contractor_id)
            | ((Request.contractor_id.is_(None)) & (Request.suggested_contractor_id == contractor_id))
        )
    start, end = _period_bounds(period, date_from, date_to, now)
    if start:
        conditions.append(Request.created_at >= start)
    if end:
        conditions.append(Request.created_at < end)
    if number:
        conditions.append(Request.number.ilike(f"%{number.strip()}%"))
    if verified is not None:
        conditions.append(Request.verified_at.is_not(None) if verified else Request.verified_at.is_(None))
    return conditions


def _unseen_condition(timeout_minutes: int, now: datetime) -> Any:
    return and_(
        Request.status == Status.ASSIGNED,
        Request.executor_seen_at.is_(None),
        Request.assigned_at < now - timedelta(minutes=timeout_minutes),
    )


def _sorted(query: Any, sort: SortKey) -> Any:
    order: dict[str, Any] = {
        "created_desc": Request.created_at.desc(),
        "created_asc": Request.created_at.asc(),
        "number_desc": Request.number.desc(),
        "number_asc": Request.number.asc(),
    }
    return query.order_by(order[sort])


@router.get("/requests", response_model=ArmListOut, summary="Реестр заявок")
async def list_requests(
    status: TabStatus | None = None,
    category_id: uuid.UUID | None = None,
    contractor_id: uuid.UUID | None = None,
    period: Period | None = None,
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    number: str | None = Query(default=None, max_length=16),
    verified: bool | None = None,
    unseen: bool = False,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    sort: SortKey = "created_desc",
    session: AsyncSession = Depends(get_session),
) -> ArmListOut:
    now = now_utc()
    settings = await load_settings(session)
    conditions = _filtered(
        category_id=category_id,
        contractor_id=contractor_id,
        period=period,
        date_from=date_from,
        date_to=date_to,
        number=number,
        verified=verified,
        now=now,
    )
    unseen_cond = _unseen_condition(settings.executor_seen_timeout_minutes, now)

    counts_row = (
        await session.execute(
            select(
                func.count(),
                *[func.count(case((Request.status == s, 1))) for s in _TAB_STATUS.values()],
                func.count(case((and_(Request.status == Status.NEW, Request.verified_at.is_(None)), 1))),
                func.count(case((unseen_cond, 1))),
            ).where(*conditions)
        )
    ).one()
    counts = ArmCounts(
        all=counts_row[0],
        new=counts_row[1],
        assigned=counts_row[2],
        in_progress=counts_row[3],
        done=counts_row[4],
        rejected=counts_row[5],
        unverified=counts_row[6],
        unseen=counts_row[7],
    )

    suggested = aliased(Contractor)
    query = (
        select(Request, Category, Contractor, suggested)
        .join(Category, Category.id == Request.category_id)
        .outerjoin(Contractor, Contractor.id == Request.contractor_id)
        .outerjoin(suggested, suggested.id == Request.suggested_contractor_id)
        .where(*conditions)
    )
    if status:
        query = query.where(Request.status == _TAB_STATUS[status])
    if unseen:
        query = query.where(unseen_cond)
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = (await session.execute(_sorted(query, sort).offset((page - 1) * page_size).limit(page_size))).all()

    items = []
    for r, c, k, s in rows:
        minutes, label, overdue = waiting(r, settings, now)
        items.append(
            ArmListItem(
                number=r.number,
                created_at=r.created_at,
                title=r.title,
                category=category_brief(c),
                address=r.address,
                status=r.status,  # type: ignore[arg-type]
                verified=r.verified_at is not None,
                contractor=ContractorBrief(id=k.id, name=k.name) if k else None,
                suggested_contractor=ContractorBrief(id=s.id, name=s.name) if s else None,
                waiting_minutes=minutes,
                waiting_label=label,
                waiting_overdue=overdue,
                unseen_by_executor=unseen_by_executor(r, settings, now),
                sla_overdue=sla_overdue(r, c.sla_hours, now),
                lat=r.lat,
                lon=r.lon,
            )
        )
    return ArmListOut(items=items, total=total, page=page, page_size=page_size, counts=counts)


@router.get(
    "/requests/export.xlsx",
    summary="Выгрузка реестра в Excel (те же фильтры)",
    response_class=Response,
    responses={200: {"content": {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {}}}},
)
async def export_requests(
    status: TabStatus | None = None,
    category_id: uuid.UUID | None = None,
    contractor_id: uuid.UUID | None = None,
    period: Period | None = None,
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    number: str | None = Query(default=None, max_length=16),
    verified: bool | None = None,
    unseen: bool = False,
    sort: SortKey = "created_desc",
    session: AsyncSession = Depends(get_session),
) -> Response:
    now = now_utc()
    settings = await load_settings(session)
    conditions = _filtered(
        category_id=category_id,
        contractor_id=contractor_id,
        period=period,
        date_from=date_from,
        date_to=date_to,
        number=number,
        verified=verified,
        now=now,
    )
    suggested = aliased(Contractor)
    query = (
        select(Request, Category, Contractor, suggested)
        .join(Category, Category.id == Request.category_id)
        .outerjoin(Contractor, Contractor.id == Request.contractor_id)
        .outerjoin(suggested, suggested.id == Request.suggested_contractor_id)
        .where(*conditions)
    )
    if status:
        query = query.where(Request.status == _TAB_STATUS[status])
    if unseen:
        query = query.where(_unseen_condition(settings.executor_seen_timeout_minutes, now))
    rows = (await session.execute(_sorted(query, sort).limit(10000))).all()
    headers = [
        "№",
        "Поступила",
        "Категория",
        "Название",
        "Адрес",
        "Уточнение места",
        "Статус",
        "На карте",
        "Исполнитель",
        "Предложен",
        "Ждёт",
        "Просрочена",
    ]
    data = []
    for r, c, k, s in rows:
        _, label, _ = waiting(r, settings, now)
        on_map = (
            "Не публикуется"
            if r.status == Status.REJECTED
            else ("Проверена" if r.verified_at else "Ждёт проверки")
        )
        data.append(
            [
                r.number,
                format_dt(r.created_at),
                c.name,
                r.title,
                r.address,
                r.address_note or "",
                status_text(r),
                on_map,
                k.name if k else "",
                s.name if s and not k else "",
                label or "",
                "да" if sla_overdue(r, c.sla_hours, now) else "",
            ]
        )
    content = registry_xlsx(data, headers, f"Реестр заявок · выгружено {format_dt(now)} (МСК)")
    filename = f"requests-{now.astimezone(MSK).strftime('%Y%m%d-%H%M')}.xlsx"
    return Response(
        content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


async def _detail(session: AsyncSession, number: str) -> ArmDetail:
    request = await get_request(session, number, with_photos=True)
    now = now_utc()
    settings = await load_settings(session)
    category = await session.get(Category, request.category_id)
    assert category is not None
    author = await session.get(User, request.author_id)
    verifier = await session.get(User, request.verified_by) if request.verified_by else None
    street = await session.get(Street, request.street_id) if request.street_id else None

    suggestion: SuggestionOut | None = None
    if request.suggested_contractor_id:
        contractor = await session.get(Contractor, request.suggested_contractor_id)
        rule = await assignment.find_assignment(session, request.street_id, request.category_id)
        if contractor:
            suggestion = SuggestionOut(
                contractor=ContractorBrief(id=contractor.id, name=contractor.name),
                street_name=street.name if street else None,
                category_name=category.name if rule and rule.category_id else "все категории",
                by_category=bool(rule and rule.category_id),
                auto_assign=bool(rule and rule.auto_assign),
                load=await assignment.contractor_load(session, contractor.id),
            )

    current: CurrentContractorOut | None = None
    if request.contractor_id:
        contractor = await session.get(Contractor, request.contractor_id)
        if contractor:
            current = CurrentContractorOut(
                id=contractor.id,
                name=contractor.name,
                load=await assignment.contractor_load(session, contractor.id),
            )

    event_rows = (
        await session.execute(
            select(RequestEvent, User)
            .outerjoin(User, User.id == RequestEvent.actor_id)
            .where(RequestEvent.request_id == request.id)
            .order_by(RequestEvent.at, RequestEvent.id)
        )
    ).all()
    events = [
        EventOut(
            id=e.id,
            at=e.at,
            action=e.action,
            text=event_text(e),
            actor_kind=e.actor_kind,  # type: ignore[arg-type]
            actor_name=u.full_name if u else None,
            actor_role=u.role if u else None,
            from_status=e.from_status,
            to_status=e.to_status,
            data=e.data or {},
        )
        for e, u in event_rows
    ]
    before, after = split_photos(list(request.photos))
    minutes, label, overdue = waiting(request, settings, now)
    return ArmDetail(
        number=request.number,
        title=request.title,
        category=category_brief(category),
        status=request.status,  # type: ignore[arg-type]
        verified=request.verified_at is not None,
        verified_at=request.verified_at,
        verified_by_name=verifier.full_name if verifier else None,
        created_at=request.created_at,
        assigned_at=request.assigned_at,
        first_assigned_at=request.first_assigned_at,
        executor_seen_at=request.executor_seen_at,
        started_at=request.started_at,
        done_at=request.done_at,
        rejected_at=request.rejected_at,
        reject_reason=request.reject_reason,
        reject_reason_label=reject_label(request),
        reject_comment=request.reject_comment,
        address=request.address,
        address_note=request.address_note,
        comment=request.comment,
        lat=request.lat,
        lon=request.lon,
        location_source=request.location_source,  # type: ignore[arg-type]
        location_source_label=LOCATION_SOURCE_LABELS.get(request.location_source, ""),
        in_city=settings.in_city(request.lat, request.lon),
        source=request.source,
        consent_at=request.consent_at,
        resident=ResidentInfo(
            full_name=author.full_name if author else "—",
            phone_masked=mask_phone(author.phone) if author else None,
            has_phone=bool(author and author.phone),
            registered_at=author.created_at if author else None,
        ),
        street_name=street.name if street else None,
        suggestion=suggestion,
        contractor=current,
        photos_before=before,
        photos_after=after,
        events=events,
        waiting_minutes=minutes,
        waiting_label=label,
        waiting_overdue=overdue,
        assign_norm_minutes=settings.assign_norm_minutes,
        unseen_by_executor=unseen_by_executor(request, settings, now),
        sla_overdue=sla_overdue(request, category.sla_hours, now),
        sla_hours=category.sla_hours,
        allowed_actions=[a.value for a in request_flow.allowed_actions(request) if a.value in _STAFF_ACTIONS],
    )


_STAFF_ACTIONS = {"verify", "reject", "assign", "reassign"}


@router.get("/requests/{number}", response_model=ArmDetail, summary="Карточка заявки")
async def get_detail(number: str, session: AsyncSession = Depends(get_session)) -> ArmDetail:
    return await _detail(session, number)


@router.post("/requests/{number}/verify", response_model=ArmDetail, summary="Проверить и показать на карте")
async def verify(
    number: str, user: User = Depends(require_staff), session: AsyncSession = Depends(get_session)
) -> ArmDetail:
    request = await get_request(session, number, lock=True)
    await request_flow.verify(session, request, user)
    await commit(session)
    return await _detail(session, number)


@router.post("/requests/{number}/reject", response_model=ArmDetail, summary="Отклонить с причиной")
async def reject(
    number: str,
    body: RejectIn,
    user: User = Depends(require_staff),
    session: AsyncSession = Depends(get_session),
) -> ArmDetail:
    request = await get_request(session, number, lock=True)
    await request_flow.reject(session, request, user, body.reason, body.comment)
    await commit(session)
    return await _detail(session, number)


@router.post(
    "/requests/{number}/assign", response_model=ArmDetail, summary="Назначить или переназначить исполнителя"
)
async def assign(
    number: str,
    body: AssignIn,
    user: User = Depends(require_staff),
    session: AsyncSession = Depends(get_session),
) -> ArmDetail:
    request = await get_request(session, number, lock=True)
    await request_flow.assign(session, request, user, body.contractor_id)
    await commit(session)
    return await _detail(session, number)


@router.patch("/requests/{number}", response_model=ArmDetail, summary="Изменить категорию или название")
async def patch_request(
    number: str,
    body: ArmPatchIn,
    user: User = Depends(require_staff),
    session: AsyncSession = Depends(get_session),
) -> ArmDetail:
    request = await get_request(session, number, lock=True)
    await request_flow.change_details(session, request, user, category_id=body.category_id, title=body.title)
    await commit(session)
    return await _detail(session, number)


@router.post(
    "/requests/{number}/reveal-phone",
    response_model=PhoneOut,
    summary="Показать телефон жителя (пишется в журнал)",
)
async def reveal_phone(
    number: str, user: User = Depends(require_staff), session: AsyncSession = Depends(get_session)
) -> PhoneOut:
    request = await get_request(session, number)
    phone = await request_flow.reveal_phone(session, request, user)
    await commit(session)
    return PhoneOut(phone=phone)


@router.get("/map/requests", response_model=ArmMapOut, summary="Все заявки на карте (кроме отклонённых)")
async def map_requests(
    category_id: uuid.UUID | None = None,
    contractor_id: uuid.UUID | None = None,
    status: TabStatus | None = None,
    period: Period | None = None,
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    verified: bool | None = None,
    session: AsyncSession = Depends(get_session),
) -> ArmMapOut:
    now = now_utc()
    conditions = _filtered(
        category_id=category_id,
        contractor_id=contractor_id,
        period=period,
        date_from=date_from,
        date_to=date_to,
        number=None,
        verified=verified,
        now=now,
    )
    query = (
        select(Request, Category, Contractor)
        .join(Category, Category.id == Request.category_id)
        .outerjoin(Contractor, Contractor.id == Request.contractor_id)
        .where(Request.status != Status.REJECTED, *conditions)
    )
    if status and status != "rejected":
        query = query.where(Request.status == _TAB_STATUS[status])
    rows = (await session.execute(query.order_by(Request.created_at.desc()).limit(5000))).all()
    items = [
        ArmMapItem(
            number=r.number,
            title=r.title,
            category=category_brief(c),
            status=r.status,  # type: ignore[arg-type]
            verified=r.verified_at is not None,
            lat=r.lat,
            lon=r.lon,
            address=r.address,
            contractor_name=k.name if k else None,
            created_at=r.created_at,
        )
        for r, c, k in rows
    ]
    return ArmMapOut(items=items, total=len(items))


@router.get("/vehicles", response_model=VehiclesOut, summary="Уборочная техника на карте (ГЛОНАСС)")
async def vehicles(session: AsyncSession = Depends(get_session)) -> VehiclesOut:
    """Активная техника с последними координатами и организацией-владельцем.

    Машина без координат от трекера (нет сигнала) в ответ не попадает.
    """
    if not get_settings().vehicles_enabled:
        return VehiclesOut(enabled=False, items=[])
    positions = {p.tracker_id: p for p in get_vehicle_source().list_positions()}
    rows = (
        await session.execute(
            select(Vehicle, Contractor)
            .outerjoin(Contractor, Contractor.id == Vehicle.contractor_id)
            .where(Vehicle.is_active.is_(True))
            .order_by(Vehicle.code)
        )
    ).all()
    items = [
        VehicleOut(
            id=v.id,
            code=v.code,
            kind=v.kind,
            status=p.status,
            lat=p.lat,
            lon=p.lon,
            updated_at=p.updated_at,
            contractor=ContractorBrief(id=c.id, name=c.name) if c else None,
        )
        for v, c in rows
        if (p := positions.get(v.tracker_id)) is not None
    ]
    return VehiclesOut(enabled=True, items=items)


# --- Исполнители ----------------------------------------------------------------------------


async def _contractor_out(session: AsyncSession, contractors: list[Contractor]) -> list[ContractorOut]:
    loads = await assignment.contractor_loads(session)
    executors = dict(
        (
            await session.execute(
                select(User.contractor_id, func.count())
                .where(User.role == Role.executor, User.is_active.is_(True))
                .group_by(User.contractor_id)
            )
        ).all()
    )
    return [
        ContractorOut(
            id=c.id,
            name=c.name,
            email=c.email,
            phone=c.phone,
            is_active=c.is_active,
            load=loads.get(c.id, 0),
            executors=int(executors.get(c.id, 0)),
        )
        for c in contractors
    ]


@router.get("/contractors", response_model=ContractorsOut, summary="Организации-исполнители с загрузкой")
async def contractors(session: AsyncSession = Depends(get_session)) -> ContractorsOut:
    rows = list((await session.execute(select(Contractor).order_by(Contractor.name))).scalars().all())
    items = await _contractor_out(session, rows)
    return ContractorsOut(items=items, total=len(items))


@router.post(
    "/contractors",
    response_model=ContractorOut,
    status_code=201,
    summary="Добавить организацию (админ)",
    dependencies=[Depends(require_admin)],
)
async def create_contractor(
    body: ContractorIn, session: AsyncSession = Depends(get_session)
) -> ContractorOut:
    contractor = Contractor(
        name=body.name.strip(), email=body.email, phone=body.phone, is_active=body.is_active
    )
    session.add(contractor)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise AppError(409, "duplicate", "Организация с таким названием уже есть") from exc
    out = (await _contractor_out(session, [contractor]))[0]
    await session.commit()
    return out


@router.patch(
    "/contractors/{contractor_id}",
    response_model=ContractorOut,
    summary="Изменить организацию (админ)",
    dependencies=[Depends(require_admin)],
)
async def patch_contractor(
    contractor_id: uuid.UUID, body: ContractorPatch, session: AsyncSession = Depends(get_session)
) -> ContractorOut:
    contractor = await session.get(Contractor, contractor_id)
    if contractor is None:
        raise AppError(404, "not_found", "Организация не найдена")
    for field in body.model_fields_set:
        value = getattr(body, field)
        if field == "name" and value is not None:
            value = value.strip()
        if field in ("name", "is_active") and value is None:
            continue
        setattr(contractor, field, value)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise AppError(409, "duplicate", "Организация с таким названием уже есть") from exc
    out = (await _contractor_out(session, [contractor]))[0]
    await session.commit()
    return out


# --- Улицы и закрепления --------------------------------------------------------------------


@router.get("/streets", response_model=StreetsOut, summary="Справочник улиц")
async def streets(session: AsyncSession = Depends(get_session)) -> StreetsOut:
    rows = (await session.execute(select(Street).order_by(Street.name))).scalars().all()
    items = [
        StreetOut(id=s.id, name=s.name, aliases=list(s.aliases or []), lat=s.lat, lon=s.lon) for s in rows
    ]
    return StreetsOut(items=items, total=len(items))


async def _assignment_out(session: AsyncSession, row: StreetAssignment) -> StreetAssignmentOut:
    street = await session.get(Street, row.street_id)
    category = await session.get(Category, row.category_id) if row.category_id else None
    contractor = await session.get(Contractor, row.contractor_id)
    assert street is not None and contractor is not None
    return StreetAssignmentOut(
        id=row.id,
        street=StreetBrief(id=street.id, name=street.name),
        category=category_brief(category) if category else None,
        contractor=ContractorBrief(id=contractor.id, name=contractor.name),
        auto_assign=row.auto_assign,
    )


@router.get("/street-assignments", response_model=StreetAssignmentsOut, summary="Закрепление улиц")
async def street_assignments(session: AsyncSession = Depends(get_session)) -> StreetAssignmentsOut:
    rows = (
        (
            await session.execute(
                select(StreetAssignment)
                .join(Street, Street.id == StreetAssignment.street_id)
                .outerjoin(Category, Category.id == StreetAssignment.category_id)
                .order_by(Street.name, Category.sort.nulls_first())
            )
        )
        .scalars()
        .all()
    )
    items = [await _assignment_out(session, r) for r in rows]
    return StreetAssignmentsOut(items=items, total=len(items))


async def _validate_refs(
    session: AsyncSession,
    street_id: uuid.UUID | None,
    category_id: uuid.UUID | None,
    contractor_id: uuid.UUID | None,
) -> None:
    if street_id and await session.get(Street, street_id) is None:
        raise AppError(422, "invalid_street", "Улица не найдена")
    if category_id and await session.get(Category, category_id) is None:
        raise AppError(422, "invalid_category", "Категория не найдена")
    if contractor_id:
        contractor = await session.get(Contractor, contractor_id)
        if contractor is None or not contractor.is_active:
            raise AppError(422, "invalid_contractor", "Исполнитель не найден или неактивен")


@router.post(
    "/street-assignments", response_model=StreetAssignmentOut, status_code=201, summary="Добавить закрепление"
)
async def create_assignment(
    body: StreetAssignmentIn, session: AsyncSession = Depends(get_session)
) -> StreetAssignmentOut:
    await _validate_refs(session, body.street_id, body.category_id, body.contractor_id)
    row = StreetAssignment(
        street_id=body.street_id,
        category_id=body.category_id,
        contractor_id=body.contractor_id,
        auto_assign=body.auto_assign,
    )
    session.add(row)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise AppError(409, "duplicate", "Для этой улицы и категории закрепление уже есть") from exc
    out = await _assignment_out(session, row)
    await session.commit()
    return out


@router.patch(
    "/street-assignments/{assignment_id}", response_model=StreetAssignmentOut, summary="Изменить закрепление"
)
async def patch_assignment(
    assignment_id: uuid.UUID, body: StreetAssignmentPatch, session: AsyncSession = Depends(get_session)
) -> StreetAssignmentOut:
    row = await session.get(StreetAssignment, assignment_id)
    if row is None:
        raise AppError(404, "not_found", "Закрепление не найдено")
    await _validate_refs(session, None, None, body.contractor_id)
    if body.contractor_id is not None:
        row.contractor_id = body.contractor_id
    if body.auto_assign is not None:
        row.auto_assign = body.auto_assign
    await session.flush()
    out = await _assignment_out(session, row)
    await session.commit()
    return out


@router.delete("/street-assignments/{assignment_id}", response_model=OkOut, summary="Удалить закрепление")
async def delete_assignment(assignment_id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> OkOut:
    row = await session.get(StreetAssignment, assignment_id)
    if row is None:
        raise AppError(404, "not_found", "Закрепление не найдено")
    await session.delete(row)
    await session.commit()
    return OkOut()


@router.get("/badge", summary="Счётчик для сайдбара: новые непроверенные заявки")
async def badge(session: AsyncSession = Depends(get_session)) -> dict[str, int]:
    value = await session.scalar(
        select(func.count())
        .select_from(Request)
        .where(Request.status == Status.NEW, Request.verified_at.is_(None))
    )
    return {"unverified": int(value or 0)}


__all__ = ["STATUS_LABELS", "router"]
