"""Выгрузки: Excel (реестр, отчёт) и PDF (отчёт) с кириллицей."""

import io
from collections.abc import Sequence
from typing import Any

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from app.models.enums import REJECT_REASON_LABELS
from app.services.fonts import cyrillic_font, cyrillic_font_bold
from app.services.reports import Report, status_text
from app.services.timefmt import format_dt, format_duration, minutes_between

HEADER_FILL = PatternFill("solid", fgColor="E9F0FC")
HEADER_FONT = Font(bold=True, color="0F1B2D")


def _write_table(
    ws: Worksheet, headers: Sequence[str], rows: Sequence[Sequence[Any]], start_row: int = 1
) -> None:
    for col, title in enumerate(headers, start=1):
        cell = ws.cell(row=start_row, column=col, value=title)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    for r_idx, row in enumerate(rows, start=start_row + 1):
        for c_idx, value in enumerate(row, start=1):
            if isinstance(value, str):
                # Пользовательский текст может содержать управляющие символы (из буфера,
                # из чужого API) — openpyxl на них падает, и выгрузка отдавала 500
                value = ILLEGAL_CHARACTERS_RE.sub("", value)
            cell = ws.cell(row=r_idx, column=c_idx, value=value)
            if isinstance(value, str):
                cell.data_type = "s"
    for col in range(1, len(headers) + 1):
        letter = get_column_letter(col)
        width = max(
            [len(str(headers[col - 1]))]
            + [len(str(row[col - 1])) for row in rows if col - 1 < len(row) and row[col - 1] is not None]
        )
        ws.column_dimensions[letter].width = min(max(10, width + 2), 60)
    ws.freeze_panes = ws.cell(row=start_row + 1, column=1)


def period_label(report: Report) -> str:
    f = report.filters
    return f"{f.date_from.strftime('%d.%m.%Y')} — {f.date_to.strftime('%d.%m.%Y')}"


def filters_label(report: Report) -> str:
    parts = [f"Период: {period_label(report)}"]
    parts.append(f"Категория: {report.category_name or 'все'}")
    parts.append(f"Исполнитель: {report.contractor_name or 'все'}")
    return " · ".join(parts)


def _request_rows(report: Report) -> list[list[Any]]:
    out = []
    for row in report.rows:
        r = row.request
        exec_minutes = minutes_between(r.created_at, r.done_at) if r.done_at else None
        out.append(
            [
                r.number,
                format_dt(r.created_at),
                row.category.name,
                r.title,
                r.address,
                status_text(r),
                row.contractor.name if row.contractor else "",
                format_dt(r.first_assigned_at),
                format_dt(r.done_at),
                format_duration(exec_minutes) if exec_minutes is not None else "",
                REJECT_REASON_LABELS.get(r.reject_reason or "", ""),
            ]
        )
    return out


REQUEST_HEADERS = [
    "№",
    "Поступила",
    "Категория",
    "Название",
    "Адрес",
    "Статус",
    "Исполнитель",
    "Назначена",
    "Выполнена",
    "Время исполнения",
    "Причина отклонения",
]


def report_xlsx(report: Report) -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Сводка"
    s = report.summary
    ws["A1"] = "Отчёт по заявкам «Дорожный Контроль»"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = filters_label(report)
    summary_rows = [
        ["Всего заявок", s["total"]],
        ["Отклонено при проверке", s["rejected"]],
        ["Выполнено", s["done"]],
        [
            "Доля выполненных (от не отклонённых)",
            f"{round(s['done_share'] * 100)}%" if s["done_share"] is not None else "—",
        ],
        ["Ещё в работе", s["in_work"]],
        ["Среднее время назначения", s["avg_assign_label"]],
        ["Норматив назначения, мин", s["assign_norm_minutes"]],
        ["Среднее время исполнения", s["avg_exec_label"]],
        ["Просрочено", s["overdue"]],
    ]
    _write_table(ws, ["Показатель", "Значение"], summary_rows, start_row=4)
    ws.append([])
    ws.append(["Отклонённые по причинам"])
    for item in report.rejected_by_reason:
        ws.append([item["label"], item["count"]])

    ws2 = wb.create_sheet("По категориям")
    _write_table(ws2, ["Категория", "Заявок"], [[c["name"], c["count"]] for c in report.by_category])

    ws3 = wb.create_sheet("По исполнителям")
    _write_table(
        ws3,
        ["Исполнитель", "Заявок", "Выполнено", "Ср. время", "Просрочено"],
        [[c["name"], c["total"], c["done"], c["avg_exec_label"], c["overdue"]] for c in report.by_contractor],
    )

    ws4 = wb.create_sheet("Заявки")
    _write_table(ws4, REQUEST_HEADERS, _request_rows(report))

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def registry_xlsx(rows: Sequence[Sequence[Any]], headers: Sequence[str], title: str) -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Заявки"
    ws["A1"] = title
    ws["A1"].font = Font(bold=True, size=13)
    _write_table(ws, headers, rows, start_row=3)
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def report_pdf(report: Report) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    regular_path = cyrillic_font()
    bold_path = cyrillic_font_bold()
    if regular_path is None:
        raise RuntimeError("Не найден TTF-шрифт с кириллицей (задайте PDF_FONT_PATH)")
    if "DK-Regular" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("DK-Regular", regular_path))
        pdfmetrics.registerFont(TTFont("DK-Bold", bold_path or regular_path))

    ink = colors.HexColor("#0F1B2D")
    muted = colors.HexColor("#5B6B7F")
    border = colors.HexColor("#E1E6ED")
    tint = colors.HexColor("#E9F0FC")

    h1 = ParagraphStyle("h1", fontName="DK-Bold", fontSize=16, leading=20, textColor=ink)
    h2 = ParagraphStyle("h2", fontName="DK-Bold", fontSize=12, leading=16, textColor=ink, spaceBefore=6)
    small = ParagraphStyle("small", fontName="DK-Regular", fontSize=9, leading=12, textColor=muted)

    def table(data: list[list[Any]], widths: list[float]) -> Table:
        t = Table(data, colWidths=widths)
        t.setStyle(
            TableStyle(
                [
                    ("FONTNAME", (0, 0), (-1, -1), "DK-Regular"),
                    ("FONTNAME", (0, 0), (-1, 0), "DK-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ("BACKGROUND", (0, 0), (-1, 0), tint),
                    ("TEXTCOLOR", (0, 0), (-1, -1), ink),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.5, border),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        return t

    s = report.summary
    share = f"{round(s['done_share'] * 100)}%" if s["done_share"] is not None else "—"
    norm_note = (
        "в нормативе"
        if s["assign_within_norm"]
        else ("выше норматива" if s["assign_within_norm"] is False else "")
    )
    story: list[Any] = [
        Paragraph("Отчёт по заявкам «Дорожный Контроль»", h1),
        Spacer(1, 2 * mm),
        Paragraph(filters_label(report), small),
        Paragraph(f"Сформирован: {format_dt(report.generated_at)} (МСК)", small),
        Spacer(1, 5 * mm),
        table(
            [
                ["Показатель", "Значение", "Пояснение"],
                ["Всего заявок", str(s["total"]), f"{s['rejected']} отклонено при проверке"],
                ["Выполнено", f"{s['done']} ({share})", f"{s['in_work']} ещё в работе"],
                [
                    "Среднее время назначения",
                    s["avg_assign_label"],
                    f"{norm_note} {s['assign_norm_minutes']} мин".strip(),
                ],
                ["Среднее время исполнения", s["avg_exec_label"], f"{s['overdue']} заявок просрочено"],
            ],
            [60 * mm, 40 * mm, 70 * mm],
        ),
        Paragraph("Заявки по категориям", h2),
        table(
            [["Категория", "Заявок"]] + [[c["name"], str(c["count"])] for c in report.by_category],
            [130 * mm, 40 * mm],
        ),
        Paragraph("Исполнители", h2),
        table(
            [["Исполнитель", "Заявок", "Выполнено", "Ср. время", "Просрочено"]]
            + [
                [c["name"], str(c["total"]), str(c["done"]), c["avg_exec_label"], str(c["overdue"])]
                for c in report.by_contractor
            ],
            [70 * mm, 22 * mm, 25 * mm, 28 * mm, 25 * mm],
        ),
        Paragraph("Отклонённые по причинам", h2),
        table(
            [["Причина", "Заявок"]] + [[r["label"], str(r["count"])] for r in report.rejected_by_reason],
            [130 * mm, 40 * mm],
        ),
    ]

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title="Отчёт по заявкам",
        author="Дорожный Контроль",
    )
    doc.build(story)
    return buffer.getvalue()
