"""Отчёт на фиксированном наборе данных с известными временами → точные числа; выгрузки."""

import base64
import io
import re
import uuid
import zlib
from datetime import date, datetime, timedelta

from httpx import AsyncClient
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Category, Request
from app.models.enums import Status
from app.services.reports import ReportFilters, build_report
from app.services.timefmt import MSK, format_duration
from tests.conftest import Actors, contractor_by_name

BASE = datetime(2026, 11, 10, 9, 0, tzinfo=MSK)
NOW = datetime(2026, 11, 20, 12, 0, tzinfo=MSK)


async def _add(
    db: AsyncSession,
    actors: Actors,
    n: int,
    category: str,
    status: Status,
    *,
    created: timedelta,
    assigned: timedelta | None = None,
    done: timedelta | None = None,
    contractor: str | None = None,
    verified: bool = True,
    reason: str | None = None,
) -> Request:
    cat = (await db.execute(select(Category).where(Category.code == category))).scalar_one()
    created_at = BASE + created
    row = Request(
        id=uuid.uuid4(),
        number=f"2026-{n:04d}",
        author_id=actors.resident.id,
        category_id=cat.id,
        title=cat.default_title,
        lat=57.76,
        lon=40.93,
        address="ул. Горная, 1",
        location_source="gps",
        status=status,
        consent_at=created_at,
        created_at=created_at,
        verified_at=created_at + timedelta(minutes=5) if verified else None,
        first_assigned_at=created_at + assigned if assigned else None,
        assigned_at=created_at + assigned if assigned else None,
        done_at=created_at + done if done else None,
        contractor_id=(await contractor_by_name(db, contractor)).id if contractor else None,
        reject_reason=reason,
        rejected_at=created_at + timedelta(minutes=30) if reason else None,
    )
    db.add(row)
    return row


async def _dataset(db: AsyncSession, actors: Actors) -> None:
    # 1) яма, Дорсервис: назначена через 10 мин, выполнена через 20 ч (норматив 72 ч)
    await _add(
        db,
        actors,
        1,
        "pothole",
        Status.DONE,
        created=timedelta(hours=0),
        assigned=timedelta(minutes=10),
        done=timedelta(hours=20),
        contractor="Дорсервис",
    )
    # 2) гололёд, Дорсервис: назначена через 20 мин, выполнена через 8 ч — просрочка (норматив 6 ч)
    await _add(
        db,
        actors,
        2,
        "ice",
        Status.DONE,
        created=timedelta(days=1),
        assigned=timedelta(minutes=20),
        done=timedelta(hours=8),
        contractor="Дорсервис",
    )
    # 3) снег, Чистый город: назначена через 30 мин, в работе (норматив 24 ч; на NOW прошло >24 ч — просрочка)
    await _add(
        db,
        actors,
        3,
        "snow",
        Status.IN_PROGRESS,
        created=timedelta(days=2),
        assigned=timedelta(minutes=30),
        contractor="Чистый город",
    )
    # 4) знак, проверена, без исполнителя — «ещё в работе»
    await _add(db, actors, 4, "sign", Status.NEW, created=timedelta(days=9, hours=20))
    # 5) тротуар, отклонена как дубль
    await _add(
        db,
        actors,
        5,
        "sidewalk",
        Status.REJECTED,
        created=timedelta(days=3),
        verified=False,
        reason="duplicate",
    )
    # 6) яма, отклонена как ложная
    await _add(
        db, actors, 6, "pothole", Status.REJECTED, created=timedelta(days=4), verified=False, reason="fake"
    )
    # 7) вне периода — не должна попасть
    await _add(
        db,
        actors,
        7,
        "pothole",
        Status.DONE,
        created=timedelta(days=-30),
        assigned=timedelta(minutes=5),
        done=timedelta(hours=1),
        contractor="Дорсервис",
    )
    await db.commit()


def _filters(**kw) -> ReportFilters:
    return ReportFilters(date_from=date(2026, 11, 1), date_to=date(2026, 11, 30), **kw)


async def test_report_exact_numbers(db: AsyncSession, actors: Actors) -> None:
    await _dataset(db, actors)
    report = await build_report(db, _filters(), now=NOW)
    s = report.summary
    assert s["total"] == 6
    assert s["rejected"] == 2
    assert s["done"] == 2
    assert s["done_share"] == 0.5  # 2 из 4 неотклонённых
    assert s["in_work"] == 2  # №3 в работе + №4 проверена без исполнителя
    assert s["avg_assign_minutes"] == 20.0  # (10 + 20 + 30) / 3
    assert s["avg_assign_label"] == "20 мин"
    assert s["assign_within_norm"] is False  # норматив 15 мин
    assert s["avg_exec_minutes"] == 14 * 60  # (20 ч + 8 ч) / 2
    assert s["avg_exec_label"] == "14 ч"
    # №2 (8 ч > 6 ч) и №3 (снег, открыта больше 24 ч). №4 — знак, открыт 7 ч из 48 ч норматива
    assert s["overdue"] == 2

    by_cat = {c["name"]: c["count"] for c in report.by_category}
    assert by_cat == {"Ямы": 2, "Гололёд": 1, "Снежные заносы": 1, "Дорожные знаки": 1, "Тротуары": 1}
    assert report.by_category[0]["name"] == "Ямы"

    by_contr = {c["name"]: c for c in report.by_contractor}
    assert by_contr["МУП «Дорсервис»"]["total"] == 2
    assert by_contr["МУП «Дорсервис»"]["done"] == 2
    assert by_contr["МУП «Дорсервис»"]["avg_exec_label"] == "14 ч"
    assert by_contr["МУП «Дорсервис»"]["overdue"] == 1
    assert by_contr["ООО «Чистый город»"]["total"] == 1
    assert by_contr["ООО «Чистый город»"]["overdue"] == 1
    assert by_contr["ООО «СеверДорСтрой»"]["total"] == 0

    reasons = {r["reason"]: r["count"] for r in report.rejected_by_reason}
    assert reasons["duplicate"] == 1 and reasons["fake"] == 1 and reasons["other"] == 0


async def test_report_filters(db: AsyncSession, actors: Actors) -> None:
    await _dataset(db, actors)
    dorservis = await contractor_by_name(db, "Дорсервис")
    report = await build_report(db, _filters(contractor_id=dorservis.id), now=NOW)
    assert report.summary["total"] == 2
    assert report.contractor_name == "МУП «Дорсервис»"
    ice = (await db.execute(select(Category).where(Category.code == "ice"))).scalar_one()
    report = await build_report(db, _filters(category_id=ice.id), now=NOW)
    assert report.summary["total"] == 1
    narrow = ReportFilters(date_from=date(2026, 11, 10), date_to=date(2026, 11, 10))
    report = await build_report(db, narrow, now=NOW)
    assert report.summary["total"] == 1


def test_duration_format() -> None:
    assert format_duration(12) == "12 мин"
    assert format_duration(22 * 60) == "22 ч"
    assert format_duration(27 * 60) == "1 д 3 ч"
    assert format_duration(48 * 60) == "2 д"
    assert format_duration(None) == "—"


async def test_report_api_and_exports(client: AsyncClient, db: AsyncSession, actors: Actors) -> None:
    await _dataset(db, actors)
    params = {"from": "2026-11-01", "to": "2026-11-30"}
    h = actors.manager.headers
    r = await client.get("/api/reports/summary", params=params, headers=h)
    assert r.status_code == 200
    assert r.json()["summary"]["total"] == 6

    r = await client.get("/api/reports/export.xlsx", params=params, headers=h)
    assert r.status_code == 200
    assert "spreadsheetml" in r.headers["content-type"]
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Сводка", "По категориям", "По исполнителям", "Заявки"]
    numbers = [row[0] for row in wb["Заявки"].iter_rows(min_row=2, values_only=True)]
    assert sorted(numbers) == [f"2026-000{i}" for i in range(1, 7)]

    r = await client.get("/api/reports/export.pdf", params=params, headers=h)
    assert r.status_code == 200
    assert r.content.startswith(b"%PDF")
    assert _pdf_has_cyrillic(r.content)

    bad = await client.get(
        "/api/reports/summary", params={"from": "2026-12-01", "to": "2026-11-01"}, headers=h
    )
    assert bad.status_code == 422


def _pdf_has_cyrillic(pdf: bytes) -> bool:
    """Ищем в ToUnicode-картах шрифта коды кириллицы (U+0410–U+044F)."""
    chunks = []
    for match in re.finditer(rb">>\s*stream\r?\n", pdf):
        raw = pdf[match.end() : pdf.index(b"endstream", match.end())].rstrip(b"\r\n")
        if raw.endswith(b"~>"):  # ASCII85 поверх Flate
            raw = base64.a85decode(raw[:-2])
        try:
            chunks.append(zlib.decompress(raw))
        except zlib.error:
            continue
    blob = b"".join(chunks)
    return b"beginbfchar" in blob and bool(re.search(rb"<04[1-4][0-9A-Fa-f]>", blob))


async def test_registry_export_xlsx(
    client: AsyncClient, db: AsyncSession, actors: Actors, create_request
) -> None:
    await create_request()
    await create_request(category="ice")
    r = await client.get("/api/arm/requests/export.xlsx", headers=actors.manager.headers)
    assert r.status_code == 200
    assert r.headers["content-disposition"].startswith("attachment;")
    wb = load_workbook(io.BytesIO(r.content))
    ws = wb["Заявки"]
    rows = list(ws.iter_rows(min_row=4, values_only=True))
    assert len(rows) == 2
    assert {row[2] for row in rows} == {"Ямы", "Гололёд"}
    r = await client.get(
        "/api/arm/requests/export.xlsx",
        params={"category_id": str(uuid.uuid4())},
        headers=actors.manager.headers,
    )
    wb = load_workbook(io.BytesIO(r.content))
    assert list(wb["Заявки"].iter_rows(min_row=4, values_only=True)) == []
