import { beforeEach, describe, expect, it } from "vitest";

import {
  botReducer,
  canSubmit,
  initialState,
  loadDraft,
  MAX_PHOTOS,
  nextStep,
  saveDraft,
  type BotState,
  type DraftLocation,
} from "./botReducer";

const location: DraftLocation = {
  lat: 57.774,
  lon: 40.94,
  address: "проспект Мира, 12",
  note: "",
  source: "gps",
  inCity: true,
  approximate: false,
};
const photo = (id: string) => ({ id, name: `${id}.jpg`, size: 1_800_000 });

function run(state: BotState, ...actions: Parameters<typeof botReducer>[1][]): BotState {
  return actions.reduce(botReducer, state);
}

describe("шаги чат-бота", () => {
  it("без согласия первым идёт шаг согласия", () => {
    const s = initialState(false);
    expect(s.step).toBe("consent");
    expect(run(s, { type: "category", id: "c1", name: "Гололёд" }).step).toBe("consent");
    expect(run(s, { type: "consent" }).step).toBe("category");
  });

  it("полный сценарий: категория → фото → место → комментарий → сводка → отправка", () => {
    let s = initialState(true);
    expect(s.step).toBe("category");
    s = run(s, { type: "category", id: "c1", name: "Гололёд" });
    expect(s.step).toBe("photo");
    s = run(s, { type: "addPhotos", photos: [photo("p1")] });
    expect(s.step).toBe("location");
    s = run(s, { type: "locating" });
    expect(s.geo).toBe("locating");
    s = run(s, { type: "located", location });
    expect(s.step).toBe("location");
    expect(canSubmit(s)).toBe(false); // место ещё не подтверждено
    s = run(s, { type: "confirmLocation" });
    expect(s.step).toBe("comment");
    s = run(s, { type: "comment", text: "  Скользко у остановки  " });
    expect(s.comment).toBe("Скользко у остановки");
    expect(s.step).toBe("summary");
    expect(canSubmit(s)).toBe(true);
    s = run(s, { type: "submit" });
    expect(s.step).toBe("sending");
    s = run(s, { type: "submitted", number: "2026-0147", at: "2026-11-28T06:12:00Z" });
    expect(s.step).toBe("done");
    expect(s.result).toEqual({ number: "2026-0147", at: "2026-11-28T06:12:00Z" });
  });

  it("без фото дальше не пускает", () => {
    let s = run(initialState(true), { type: "category", id: "c1", name: "Яма" });
    s = run(s, { type: "removePhoto", id: "nope" });
    expect(s.step).toBe("photo");
    s = run(s, { type: "addPhotos", photos: [photo("a")] }, { type: "removePhoto", id: "a" });
    expect(s.step).toBe("photo");
  });

  it("не больше 5 фото", () => {
    let s = run(initialState(true), { type: "category", id: "c1", name: "Яма" });
    s = run(s, { type: "addPhotos", photos: ["1", "2", "3", "4", "5", "6"].map(photo) });
    expect(s.photos).toHaveLength(MAX_PHOTOS);
    expect(s.error).toMatch(/не больше 5/);
  });

  it("отказ в геопозиции → точка на карте считается подтверждённой", () => {
    let s = run(
      initialState(true),
      { type: "category", id: "c1", name: "Яма" },
      { type: "addPhotos", photos: [photo("a")] },
    );
    s = run(s, { type: "geoDenied" });
    expect(s.geo).toBe("denied");
    expect(s.step).toBe("location");
    s = run(s, { type: "setLocation", location: { ...location, source: "map" } });
    expect(s.locationConfirmed).toBe(true);
    expect(s.step).toBe("comment");
  });

  it("пропуск комментария", () => {
    let s = run(
      initialState(true),
      { type: "category", id: "c1", name: "Яма" },
      { type: "addPhotos", photos: [photo("a")] },
      { type: "setLocation", location },
      { type: "skipComment" },
    );
    expect(s.comment).toBeNull();
    expect(s.step).toBe("summary");
    s = run(s, { type: "failed", error: "Сеть недоступна" });
    expect(s.step).toBe("summary");
    expect(s.error).toBe("Сеть недоступна");
  });

  it("отправка без заполненных шагов не происходит", () => {
    const s = run(initialState(true), { type: "submit" });
    expect(s.step).toBe("category");
    expect(s.error).toBeTruthy();
  });

  it("«Новая заявка» сбрасывает черновик", () => {
    const s = run(
      initialState(true),
      { type: "category", id: "c1", name: "Яма" },
      { type: "reset", hasConsent: true },
    );
    expect(s).toEqual(initialState(true));
    expect(nextStep(s)).toBe("category");
  });
});

describe("черновик в sessionStorage", () => {
  beforeEach(() => sessionStorage.clear());

  it("сохраняется и восстанавливается после перезагрузки", () => {
    const s = run(
      initialState(true),
      { type: "category", id: "c1", name: "Яма" },
      { type: "addPhotos", photos: [photo("a")] },
    );
    saveDraft(s);
    const restored = loadDraft();
    expect(restored?.category).toEqual({ id: "c1", name: "Яма" });
    expect(restored?.photos).toHaveLength(1);
    expect(restored?.step).toBe("location");
  });

  it("незавершённая отправка восстанавливается на шаге сводки", () => {
    const s: BotState = { ...initialState(true), step: "sending" };
    saveDraft(s);
    expect(loadDraft()?.step).toBe("summary");
  });
});
