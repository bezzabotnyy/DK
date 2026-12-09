"""Отчёты по заявкам (SPEC §11). Заявка попадает в период по created_at."""

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Category, Contractor, Request
from app.models.enums import REJECT_REASON_LABELS, STATUS_LABELS, Status
from app.services.settings_store import load_settings
from app.services.timefmt import MSK, format_duration, minutes_between, now_utc


@dataclass
class ReportFilters:
    date_from: date
    date_to: date  # включительно
    category_id: uuid.UUID | None = None
    contractor_id: uuid.UUID | None = None

    @property
    def start(self) -> datetime:
        return datetime(self.date_from.year, self.date_from.month, self.date_from.day, tzinfo=MSK)

    @property
    def end(self) -> datetime:
        d = self.date_to + timedelta(days=1)
        return datetime(d.year, d.month, d.day, tzinfo=MSK)


@dataclass
class ReportRow:
    request: Request
    category: Category
    contractor: Contractor | None


@dataclass
class Report:
    filters: ReportFilters
    generated_at: datetime
    category_name: str | None
    contractor_name: str | None
    summary: dict[str, Any]
    by_category: list[dict[str, Any]]
    by_contractor: list[dict[str, Any]]
    rejected_by_reason: list[dict[str, Any]]
    rows: list[ReportRow] = field(default_factory=list)


def is_overdue(request: Request, sla_hours: int, now: datetime) -> bool:
    if request.status == Status.REJECTED:
        return False
    end = request.done_at or now
    return minutes_between(request.created_at, end) > sla_hours * 60


def _avg(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


async def load_rows(session: AsyncSession, filters: ReportFilters) -> list[ReportRow]:
    query = (
        select(Request, Category, Contractor)
        .join(Category, Category.id == Request.category_id)
        .outerjoin(Contractor, Contractor.id == Request.contractor_id)
        .where(Request.created_at >= filters.start, Request.created_at < filters.end)
        .order_by(Request.created_at)
    )
    if filters.category_id:
        query = query.where(Request.category_id == filters.category_id)
    if filters.contractor_id:
        query = query.where(Request.contractor_id == filters.contractor_id)
    result = await session.execute(query)
    return [ReportRow(request=r, category=c, contractor=k) for r, c, k in result.all()]


async def build_report(session: AsyncSession, filters: ReportFilters, now: datetime | None = None) -> Report:
    now = now or now_utc()
    settings = await load_settings(session)
    rows = await load_rows(session, filters)
    requests = [r.request for r in rows]

    total = len(requests)
    rejected = sum(1 for r in requests if r.status == Status.REJECTED)
    done = sum(1 for r in requests if r.status == Status.DONE)
    not_rejected = total - rejected
    in_work = sum(
        1
        for r in requests
        if r.status in (Status.ASSIGNED, Status.IN_PROGRESS) or (r.status == Status.NEW and r.verified_at)
    )
    assign_minutes = [
        minutes_between(r.created_at, r.first_assigned_at) for r in requests if r.first_assigned_at
    ]
    exec_minutes = [minutes_between(r.created_at, r.done_at) for r in requests if r.done_at]
    overdue = sum(1 for row in rows if is_overdue(row.request, row.category.sla_hours, now))
    avg_assign = _avg(assign_minutes)
    avg_exec = _avg(exec_minutes)

    summary = {
        "total": total,
        "rejected": rejected,
        "done": done,
        "done_share": (done / not_rejected) if not_rejected else None,
        "in_work": in_work,
        "avg_assign_minutes": avg_assign,
        "avg_assign_label": format_duration(avg_assign),
        "assign_norm_minutes": settings.assign_norm_minutes,
        "assign_within_norm": (avg_assign <= settings.assign_norm_minutes)
        if avg_assign is not None
        else None,
        "avg_exec_minutes": avg_exec,
        "avg_exec_label": format_duration(avg_exec),
        "overdue": overdue,
    }

    categories = (await session.execute(select(Category).order_by(Category.sort))).scalars().all()
    by_category: list[dict[str, Any]] = []
    for category in categories:
        if filters.category_id and category.id != filters.category_id:
            continue
        count = sum(1 for row in rows if row.category.id == category.id)
        if count or category.is_active:
            by_category.append({"category_id": category.id, "name": category.name, "count": count})
    by_category.sort(key=lambda item: (-item["count"], item["name"]))

    contractors = (await session.execute(select(Contractor).order_by(Contractor.name))).scalars().all()
    by_contractor: list[dict[str, Any]] = []
    for contractor in contractors:
        if filters.contractor_id and contractor.id != filters.contractor_id:
            continue
        own = [row for row in rows if row.contractor and row.contractor.id == contractor.id]
        if not own and not contractor.is_active:
            continue
        own_exec = [
            minutes_between(r.request.created_at, r.request.done_at) for r in own if r.request.done_at
        ]
        avg = _avg(own_exec)
        by_contractor.append(
            {
                "contractor_id": contractor.id,
                "name": contractor.name,
                "total": len(own),
                "done": sum(1 for r in own if r.request.status == Status.DONE),
                "avg_exec_minutes": avg,
                "avg_exec_label": format_duration(avg),
                "overdue": sum(1 for r in own if is_overdue(r.request, r.category.sla_hours, now)),
            }
        )
    by_contractor.sort(key=lambda item: (-item["total"], item["name"]))

    rejected_by_reason: list[dict[str, Any]] = []
    for reason, label in REJECT_REASON_LABELS.items():
        count = sum(1 for r in requests if r.status == Status.REJECTED and r.reject_reason == reason)
        rejected_by_reason.append({"reason": reason, "label": label, "count": count})

    category_name = next((c.name for c in categories if c.id == filters.category_id), None)
    contractor_name = next((c.name for c in contractors if c.id == filters.contractor_id), None)
    return Report(
        filters=filters,
        generated_at=now,
        category_name=category_name,
        contractor_name=contractor_name,
        summary=summary,
        by_category=by_category,
        by_contractor=by_contractor,
        rejected_by_reason=rejected_by_reason,
        rows=rows,
    )


def status_text(request: Request) -> str:
    if request.status == Status.NEW:
        return "Принята" if request.verified_at else "Новая (ждёт проверки)"
    return STATUS_LABELS[request.status]
