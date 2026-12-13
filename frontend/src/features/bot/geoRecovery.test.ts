import { describe, expect, it } from "vitest";

import { botReducer, initialState, restoreDraft, type BotState } from "./botReducer";

const pending: BotState = {
  ...initialState(true),
  category: { id: "c", name: "Ямы" },
  photos: [{ id: "p", name: "test.jpg", size: 10 }],
  step: "location",
  geo: "locating",
};
const point = { lat: 57.76, lon: 40.93, address: "ул. Горная", note: "", source: "map", inCity: true, approximate: false } as const;

describe("геопозиция черновика", () => {
  it("возобновляет запрос координат после перезагрузки", () => {
    expect(restoreDraft(pending, true).geo).toBe("idle");
  });
  it("сохраняет подтверждённую вручную точку при запоздалом ответе GPS", () => {
    const manual = botReducer(pending, { type: "setLocation", location: point });
    expect(botReducer(manual, { type: "located", location: { ...point, lat: 58, source: "gps" } })).toEqual(manual);
    expect(botReducer(manual, { type: "geoDenied" })).toEqual(manual);
  });
});
