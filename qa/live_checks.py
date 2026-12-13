"""Проверки на запущенном QA Compose. Запускать при отсутствии параллельной записи в демобазу."""

import asyncio
import io
import os
import statistics
import sys
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import asyncpg
import httpx
from openpyxl import load_workbook
from pypdf import PdfReader
from sqlalchemy.engine import make_url

sys.path.insert(0, "/app")
from app.seed import DEMO_PASSWORD


async def main():
    url = make_url(os.environ["TEST_DATABASE_URL"])
    assert url.host == "db" and url.database == "dkqa_test", "Нужен изолированный QA Compose"
    conn = await asyncpg.connect(url.set(drivername="postgresql", database="dk").render_as_string(hide_password=False))
    today = datetime.now(ZoneInfo("Europe/Moscow")).date()
    start = today - timedelta(days=29)
    async with httpx.AsyncClient(base_url="http://frontend/api", timeout=10) as api:
        login = await api.post("auth/login", json={"email": "manager@dk.local", "password": DEMO_PASSWORD})
        login.raise_for_status()
        headers = {"Authorization": "Bearer " + login.json()["access_token"]}
        rows = await conn.fetch("""
            SELECT number, status, verified_at IS NOT NULL AS verified FROM requests
            WHERE (created_at AT TIME ZONE 'Europe/Moscow')::date BETWEEN $1 AND $2
        """, start, today)
        params = {"from": str(start), "to": str(today)}
        counts = {status: sum(r["status"] == status for r in rows) for status in ("DONE", "REJECTED")}
        labels = {"DONE": "Выполнена", "REJECTED": "Отклонена", "ASSIGNED": "Назначена", "IN_PROGRESS": "В работе"}
        reference = {r["number"]: labels.get(r["status"], "Принята" if r["verified"] else "Новая (ждёт проверки)") for r in rows}
        xlsx = await api.get("reports/export.xlsx", headers=headers, params=params)
        xlsx.raise_for_status()
        book = load_workbook(io.BytesIO(xlsx.content), read_only=True)
        values = list(book["Заявки"].values)[1:]
        assert len(values) == len(reference) and {r[0]:r[5] for r in values} == reference
        pdf = await api.get("reports/export.pdf", headers=headers, params=params)
        pdf.raise_for_status()
        pages = PdfReader(io.BytesIO(pdf.content)).pages
        pdf_text = " ".join(" ".join(page.extract_text().split()) for page in pages)
        for expected in [f"Всего заявок {len(rows)}", f"{counts['REJECTED']} отклонено", f"Выполнено {counts['DONE']}"]:
            assert expected in pdf_text, expected
        print("REPORT", len(rows), counts, "pdf_pages", len(pages), "xlsx_sheets", len(book.sheetnames))
        print("PDF_REQUEST_NUMBERS", sum(r["number"] in pdf_text for r in rows), "of", len(rows))
        pending = await conn.fetchrow("SELECT number, id FROM requests WHERE verified_at IS NULL AND status='NEW' LIMIT 1")
        assert pending is not None
        async with httpx.AsyncClient(base_url="http://frontend/api") as guest:
            denied = await guest.post("arm/requests/" + pending["number"] + "/verify")
        assert denied.status_code == 401
        assert await conn.fetchval("SELECT verified_at IS NULL AND status='NEW' FROM requests WHERE id=$1", pending["id"])
        print("T10", denied.status_code, "status/verification unchanged")
        empty = {"from": "2000-01-01", "to": "2000-01-01"}
        res = await api.get("reports/summary", headers=headers, params=empty)
        assert res.json()["summary"]["total"] == 0
        for ext in ["pdf", "xlsx"]:
            response = await api.get("reports/export." + ext, headers=headers, params=empty)
            response.raise_for_status()
            if ext == "pdf":
                assert "Всего заявок 0" in " ".join(PdfReader(io.BytesIO(response.content)).pages[0].extract_text().split())
            else:
                assert len(list(load_workbook(io.BytesIO(response.content))["Заявки"].values)) == 1
        visible = await conn.fetch("""SELECT number,lat,lon FROM requests WHERE verified_at IS NOT NULL
            AND status <> 'REJECTED' AND (status <> 'DONE' OR done_at >= now() - interval '7 days')""")
        observed = (await api.get("public/map/requests")).json()["items"]
        assert {r["number"]:(r["lat"],r["lon"]) for r in observed} == {r["number"]:(r["lat"],r["lon"]) for r in visible}
        assert (await api.get("public/vehicles")).json() == {"enabled": False, "items":[]}
        print("MAP", len(visible), "vehicles=0; empty XLSX/PDF OK")
        for n in [1, 2, 4]:
            async def read():
                t = time.perf_counter()
                response = await api.get("public/map/requests")
                response.raise_for_status()
                return (time.perf_counter() - t) * 1000
            batches = [await asyncio.gather(*(read() for _ in range(n))) for _ in range(3)]
            times = [ms for group in batches for ms in group]
            print("READ", n, "clients", len(times), "requests; median/max ms", round(statistics.median(times)), round(max(times)))
    await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
