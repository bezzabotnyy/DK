import { describe, expect, it } from "vitest";

import tokens from "../../../design/tokens.json";
import { markerColor, PUBLIC_LEGEND, statusLabel, statusStyle, UNVERIFIED_MARKER } from "./status";

describe("статусы: подписи и цвета из design/tokens.json", () => {
  it.each([
    ["NEW", "Новая", "#E6EEFC", "#1A4FB0"],
    ["ASSIGNED", "Назначена", "#EFE9FB", "#5B3BA8"],
    ["IN_PROGRESS", "В работе", "#FFF1D6", "#8A5A00"],
    ["DONE", "Выполнена", "#E3F4EA", "#1D6B3F"],
    ["REJECTED", "Отклонена", "#FCE8E8", "#A12B2B"],
  ] as const)("%s → %s", (code, label, bg, fg) => {
    const s = statusStyle(code);
    expect(s.label).toBe(label);
    expect(s.bg).toBe(bg);
    expect(s.fg).toBe(fg);
    expect(s.label).toBe(tokens.status[code].label);
  });

  it("проверенная новая — «Принята» на портале и «Новая» в АРМ", () => {
    expect(statusLabel("NEW", true)).toBe("Принята");
    expect(statusLabel("NEW", false)).toBe("Новая");
    expect(statusLabel("NEW", true, "arm")).toBe("Новая");
  });

  it("цвета маркеров", () => {
    expect(markerColor("IN_PROGRESS", true)).toBe("#E8A317");
    expect(markerColor("ASSIGNED", true)).toBe("#7B5CD6");
    expect(markerColor("DONE", true)).toBe("#2E9E5B");
    expect(markerColor("NEW", true)).toBe("#5A7FA6");
    expect(markerColor("NEW", false)).toBe(UNVERIFIED_MARKER);
    expect(markerColor("REJECTED", true)).toBeNull();
  });

  it("легенда публичной карты без отклонённых", () => {
    expect(PUBLIC_LEGEND.map((l) => l.label)).toEqual([
      "Принята",
      "Назначена",
      "В работе",
      "Выполнена за неделю",
    ]);
  });
});
