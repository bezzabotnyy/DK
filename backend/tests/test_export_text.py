import io

from openpyxl import load_workbook

from app.services.exports import registry_xlsx


def test_registry_preserves_literal_cell_text() -> None:
    content = registry_xlsx([["=улица", 17]], ["Название", "Количество"], "Проверка")
    sheet = load_workbook(io.BytesIO(content)).active
    assert sheet["A4"].value == "=улица"
    assert sheet["A4"].data_type == "s"
    assert sheet["B4"].value == 17 and sheet["B4"].data_type == "n"
