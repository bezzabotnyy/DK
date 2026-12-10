import { beforeEach, describe, expect, it } from "vitest";

import {
  botReducer,
  canSubmit,
  clearDraft,
  draftKey,
  initialState,
  loadDraft,
  MAX_PHOTOS,
  nextStep,
  purgeDrafts,
  restoreDraft,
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

const ALICE = "11111111-aaaa-4aaa-8aaa-000000000001";
const BOB = "22222222-bbbb-4bbb-8bbb-000000000002";

/** Черновик жительницы A, дошедшей до сводки: согласие, категория, фото, место, комментарий. */
function aliceSummary(): BotState {
  return run(
    initialState(true),
    { type: "category", id: "c1", name: "Яма" },
    { type: "addPhotos", photos: [photo("a")] },
    { type: "setLocation", location },
    { type: "comment", text: "Яма у подъезда" },
  );
}

describe("черновик в sessionStorage", () => {
  beforeEach(() => sessionStorage.clear());

  it("сохраняется и восстанавливается после перезагрузки", () => {
    const s = run(
      initialState(true),
      { type: "category", id: "c1", name: "Яма" },
      { type: "addPhotos", photos: [photo("a")] },
    );
    saveDraft(ALICE, s);
    const restored = loadDraft(ALICE, true);
    expect(restored?.category).toEqual({ id: "c1", name: "Яма" });
    expect(restored?.photos).toHaveLength(1);
    expect(restored?.step).toBe("location");
  });

  it("незавершённая отправка восстанавливается на шаге сводки", () => {
    const s: BotState = { ...initialState(true), step: "sending" };
    saveDraft(ALICE, s);
    expect(loadDraft(ALICE, true)?.step).toBe("summary");
  });

  it("черновик привязан к пользователю: другой житель его не видит", () => {
    saveDraft(ALICE, aliceSummary());
    expect(sessionStorage.getItem(draftKey(ALICE))).not.toBeNull();
    expect(loadDraft(BOB, true)).toBeNull();
    expect(loadDraft(BOB, false)).toBeNull();
    // Старый общий ключ без id пользователя больше не читается
    sessionStorage.setItem("dk-bot-draft", JSON.stringify(aliceSummary()));
    expect(loadDraft(BOB, false)).toBeNull();
  });

  it("без pd_consent_at у текущего пользователя согласие из черновика сбрасывается", () => {
    saveDraft(ALICE, aliceSummary());
    const restored = loadDraft(ALICE, false);
    expect(restored?.consent).toBe(false);
    expect(restored?.step).toBe("consent");
    expect(restored && canSubmit(restored)).toBe(false);
    // Свои данные черновика сохраняются; после согласия бот продолжает с первого незаполненного шага
    expect(restored?.photos).toHaveLength(1);
    expect(run(restored!, { type: "consent" }).step).toBe("summary");
    // С согласием черновик восстанавливается как был
    expect(loadDraft(ALICE, true)?.step).toBe("summary");
  });

  it("restoreDraft и init: согласие — свойство пользователя, а не черновика", () => {
    const draft = aliceSummary();
    expect(restoreDraft(draft, false)).toMatchObject({ consent: false, step: "consent" });
    expect(restoreDraft(draft, true)).toMatchObject({ consent: true, step: "summary" });
    const synced = botReducer(draft, { type: "init", hasConsent: false });
    expect(synced).toMatchObject({ consent: false, step: "consent" });
    // Отправленная заявка остаётся на экране «принята»
    const done = run(draft, { type: "submit" }, { type: "submitted", number: "2026-0200" });
    expect(restoreDraft(done, false)).toMatchObject({ consent: false, step: "done" });
  });

  it("purgeDrafts удаляет черновики других пользователей и старый общий ключ", () => {
    saveDraft(ALICE, aliceSummary());
    saveDraft(BOB, initialState(false));
    sessionStorage.setItem("dk-bot-draft", "{}");
    sessionStorage.setItem("other-app-key", "keep");
    purgeDrafts(BOB);
    expect(sessionStorage.getItem(draftKey(ALICE))).toBeNull();
    expect(sessionStorage.getItem("dk-bot-draft")).toBeNull();
    expect(sessionStorage.getItem(draftKey(BOB))).not.toBeNull();
    expect(sessionStorage.getItem("other-app-key")).toBe("keep");
    purgeDrafts(null);
    expect(sessionStorage.getItem(draftKey(BOB))).toBeNull();
    expect(sessionStorage.getItem("other-app-key")).toBe("keep");
  });

  it("clearDraft удаляет только черновик своего пользователя", () => {
    saveDraft(ALICE, aliceSummary());
    saveDraft(BOB, initialState(true));
    clearDraft(ALICE);
    expect(loadDraft(ALICE, true)).toBeNull();
    expect(loadDraft(BOB, true)).not.toBeNull();
  });
});
