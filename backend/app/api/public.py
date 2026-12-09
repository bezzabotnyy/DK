"""Публичные эндпоинты: никаких ПД (имени, телефона, e-mail, фото, id автора)."""

from datetime import timedelta

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import category_brief, check_number, status_since
from app.core.config import get_settings
from app.core.deps import client_ip
from app.core.errors import AppError
from app.core.ratelimit import status_limiter
from app.db.session import get_session
from app.models import Category, Contractor
from app.models import Request as RequestModel
from app.models.enums import STATUS_LABELS, Status
from app.schemas.common import CategoryOut
from app.schemas.requests import (
    GeoResultOut,
    GeoSearchOut,
    NearbyItem,
    NearbyOut,
    PublicMapItem,
    PublicMapOut,
    PublicStatusOut,
    VehicleOut,
    VehiclesOut,
)
from app.services import geo
from app.services.assignment import haversine_m
from app.services.settings_store import load_settings
from app.services.timefmt import now_utc
from app.services.vehicles import get_vehicle_source

router = APIRouter(tags=["public"])


@router.get("/public/categories", response_model=list[CategoryOut], summary="Категории проблем")
async def categories(session: AsyncSession = Depends(get_session)) -> list[CategoryOut]:
    rows = (
        await session.execute(select(Category).where(Category.is_active.is_(True)).order_by(Category.sort))
    ).scalars()
    return [CategoryOut.model_validate(c, from_attributes=True) for c in rows]


def _parse_bbox(bbox: str | None) -> tuple[float, float, float, float] | None:
    """bbox в порядке Leaflet toBBoxString(): west,south,east,north."""
    if not bbox:
        return None
    try:
        west, south, east, north = (float(x) for x in bbox.split(","))
    except ValueError as exc:
        raise AppError(422, "invalid_bbox", "bbox: west,south,east,north") from exc
    return west, south, east, north


async def _public_items(
    session: AsyncSession, bbox: str | None, categories: str | None
) -> list[PublicMapItem]:
    settings = await load_settings(session)
    now = now_utc()
    done_since = now - timedelta(days=settings.done_visible_days)
    query = (
        select(RequestModel, Category, Contractor)
        .join(Category, Category.id == RequestModel.category_id)
        .outerjoin(Contractor, Contractor.id == RequestModel.contractor_id)
        .where(
            RequestModel.verified_at.is_not(None),
            RequestModel.status != Status.REJECTED,
            or_(
                RequestModel.status != Status.DONE,
                and_(RequestModel.status == Status.DONE, RequestModel.done_at >= done_since),
            ),
        )
        .order_by(RequestModel.created_at.desc())
    )
    box = _parse_bbox(bbox)
    if box:
        west, south, east, north = box
        query = query.where(RequestModel.lat.between(south, north), RequestModel.lon.between(west, east))
    if categories:
        codes = [c.strip() for c in categories.split(",") if c.strip()]
        query = query.where(Category.code.in_(codes))
    rows = (await session.execute(query.limit(2000))).all()
    return [
        PublicMapItem(
            number=r.number,
            title=r.title,
            category=category_brief(c),
            status=r.status,  # type: ignore[arg-type]
            lat=r.lat,
            lon=r.lon,
            address=r.address,
            contractor_name=k.name if k else None,
            status_since=status_since(r),
        )
        for r, c, k in rows
    ]


@router.get("/public/map/requests", response_model=PublicMapOut, summary="Заявки на публичной карте")
async def map_requests(
    bbox: str | None = Query(default=None, description="west,south,east,north"),
    categories: str | None = Query(default=None, description="Коды категорий через запятую"),
    session: AsyncSession = Depends(get_session),
) -> PublicMapOut:
    items = await _public_items(session, bbox, categories)
    return PublicMapOut(items=items, total=len(items))


@router.get("/public/requests/nearby", response_model=NearbyOut, summary="Работы рядом")
async def nearby(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    limit: int = Query(default=10, ge=1, le=50),
    categories: str | None = None,
    session: AsyncSession = Depends(get_session),
) -> NearbyOut:
    items = await _public_items(session, None, categories)
    ranked = sorted(
        (NearbyItem(**i.model_dump(), distance_m=round(haversine_m(lat, lon, i.lat, i.lon))) for i in items),
        key=lambda x: x.distance_m,
    )
    return NearbyOut(items=ranked[:limit], total=len(ranked), updated_at=now_utc())


@router.get(
    "/public/requests/{number}/status", response_model=PublicStatusOut, summary="Статус заявки по номеру"
)
async def public_status(
    number: str, request: Request, session: AsyncSession = Depends(get_session)
) -> PublicStatusOut:
    status_limiter.check(client_ip(request), "Слишком много запросов статуса. Подождите минуту")
    row = (
        await session.execute(
            select(RequestModel, Category)
            .join(Category, Category.id == RequestModel.category_id)
            .where(RequestModel.number == check_number(number))
        )
    ).first()
    if row is None:
        raise AppError(404, "not_found", "Заявка с таким номером не найдена")
    r, c = row
    return PublicStatusOut(
        number=r.number,
        category=c.name,
        status=r.status,  # type: ignore[arg-type]
        status_label=STATUS_LABELS[r.status],
        verified=r.verified_at is not None,
        created_at=r.created_at,
        status_since=status_since(r),
    )


@router.get("/public/vehicles", response_model=VehiclesOut, summary="Уборочная техника (заглушка)")
async def vehicles(bbox: str | None = None) -> VehiclesOut:
    if not get_settings().vehicles_enabled:
        return VehiclesOut(enabled=False, items=[])
    box = _parse_bbox(bbox)
    source = get_vehicle_source()
    positions = source.list_positions((box[1], box[0], box[3], box[2]) if box else None)
    return VehiclesOut(
        enabled=True,
        items=[
            VehicleOut(id=p.id, type=p.type, status=p.status, lat=p.lat, lon=p.lon, updated_at=p.updated_at)
            for p in positions
        ],
    )


@router.get("/geo/search", response_model=GeoSearchOut, summary="Поиск адреса (Nominatim или офлайн)")
async def geo_search(
    q: str = Query(min_length=1, max_length=200), session: AsyncSession = Depends(get_session)
) -> GeoSearchOut:
    settings = await load_settings(session)
    results = await geo.search(session, q)
    return GeoSearchOut(
        items=[GeoResultOut(**r.as_dict(), in_city=settings.in_city(r.lat, r.lon)) for r in results]  # type: ignore[arg-type]
    )


@router.get("/geo/reverse", response_model=GeoResultOut, summary="Адрес по координатам")
async def geo_reverse(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    session: AsyncSession = Depends(get_session),
) -> GeoResultOut:
    settings = await load_settings(session)
    result = await geo.reverse(session, lat, lon)
    return GeoResultOut(**result.as_dict(), in_city=settings.in_city(lat, lon))  # type: ignore[arg-type]
