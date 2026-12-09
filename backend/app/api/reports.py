import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import require_staff
from app.core.errors import AppError
from app.db.session import get_session
from app.schemas.admin import (
    ReportCategoryRow,
    ReportContractorRow,
    ReportOut,
    ReportReasonRow,
    ReportSummary,
)
from app.services.exports import report_pdf, report_xlsx
from app.services.reports import Report, ReportFilters, build_report
from app.services.timefmt import MSK, now_utc

router = APIRouter(prefix="/reports", tags=["reports"], dependencies=[Depends(require_staff)])


def _filters(
    date_from: date | None,
    date_to: date | None,
    category_id: uuid.UUID | None,
    contractor_id: uuid.UUID | None,
) -> ReportFilters:
    today = now_utc().astimezone(MSK).date()
    date_to = date_to or today
    date_from = date_from or (date_to - timedelta(days=29))
    if date_from > date_to:
        raise AppError(422, "invalid_period", "Начало периода позже конца")
    if (date_to - date_from).days > 3 * 366:
        raise AppError(422, "invalid_period", "Период не больше трёх лет")
    return ReportFilters(
        date_from=date_from, date_to=date_to, category_id=category_id, contractor_id=contractor_id
    )


def _out(report: Report) -> ReportOut:
    return ReportOut(
        date_from=report.filters.date_from,
        date_to=report.filters.date_to,
        category_name=report.category_name,
        contractor_name=report.contractor_name,
        summary=ReportSummary(**report.summary),
        by_category=[ReportCategoryRow(**r) for r in report.by_category],
        by_contractor=[ReportContractorRow(**r) for r in report.by_contractor],
        rejected_by_reason=[ReportReasonRow(**r) for r in report.rejected_by_reason],
    )


@router.get("/summary", response_model=ReportOut, summary="Сводный отчёт")
async def summary(
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    category_id: uuid.UUID | None = None,
    contractor_id: uuid.UUID | None = None,
    session: AsyncSession = Depends(get_session),
) -> ReportOut:
    return _out(await build_report(session, _filters(date_from, date_to, category_id, contractor_id)))


def _filename(report: Report, ext: str) -> str:
    f = report.filters
    return f"report-{f.date_from.isoformat()}_{f.date_to.isoformat()}.{ext}"


@router.get(
    "/export.xlsx",
    summary="Отчёт в Excel",
    response_class=Response,
    responses={200: {"content": {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {}}}},
)
async def export_xlsx(
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    category_id: uuid.UUID | None = None,
    contractor_id: uuid.UUID | None = None,
    session: AsyncSession = Depends(get_session),
) -> Response:
    report = await build_report(session, _filters(date_from, date_to, category_id, contractor_id))
    return Response(
        report_xlsx(report),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_filename(report, "xlsx")}"'},
    )


@router.get(
    "/export.pdf",
    summary="Отчёт в PDF",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
async def export_pdf(
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    category_id: uuid.UUID | None = None,
    contractor_id: uuid.UUID | None = None,
    session: AsyncSession = Depends(get_session),
) -> Response:
    report = await build_report(session, _filters(date_from, date_to, category_id, contractor_id))
    return Response(
        report_pdf(report),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{_filename(report, "pdf")}"'},
    )
