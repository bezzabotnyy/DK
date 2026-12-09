import { describe, expect, it } from "vitest";

import {
  dayGroupLabel,
  extractNumber,
  formatBytes,
  formatDate,
  formatDateTime,
  formatDayMonthTime,
  formatDuration,
  formatSince,
  formatWait,
  initials,
  plural,
} from "./format";
import { formatPhoneInput, isCompletePhone } from "./phone";

// «Сейчас» — 28.11.2026 15:10 по Москве (12:10 UTC)
const NOW = new Date("2026-11-28T12:10:00Z");

describe("даты по Москве", () => {
  it("сегодня, вчера, иначе полная дата", () => {
    expect(formatDateTime("2026-11-28T11:58:00Z", NOW)).toBe("сегодня, 14:58");
    expect(formatDateTime("2026-11-27T16:30:00Z", NOW)).toBe("вчера, 19:30");
    expect(formatDateTime("2026-11-24T06:00:00Z", NOW)).toBe("24.11.2026");
  });

  it("граница суток считается по МСК, а не по UTC", () => {
    // 27.11 22:30 UTC = 28.11 01:30 МСК — это уже «сегодня»
    expect(formatDateTime("2026-11-27T22:30:00Z", NOW)).toBe("сегодня, 01:30");
    // 27.11 20:59 UTC = 27.11 23:59 МСК — «вчера»
    expect(formatDateTime("2026-11-27T20:59:00Z", NOW)).toBe("вчера, 23:59");
  });

  it("короткие форматы", () => {
    expect(formatDate("2026-11-28T06:12:00Z")).toBe("28.11.2026");
    expect(formatDayMonthTime("2026-11-28T06:12:00Z")).toBe("28.11, 09:12");
    expect(formatSince("2026-11-28T07:40:00Z", NOW)).toBe("с 10:40");
    expect(formatSince("2026-11-26T07:40:00Z", NOW)).toBe("с 26.11");
    expect(formatDateTime(null)).toBe("");
  });

  it("группы сообщений бота", () => {
    expect(dayGroupLabel("2026-11-28T06:40:00Z", NOW)).toBe("Сегодня");
    expect(dayGroupLabel("2026-11-27T06:40:00Z", NOW)).toBe("Вчера");
    expect(dayGroupLabel("2026-11-20T06:40:00Z", NOW)).toBe("20.11.2026");
  });
});

describe("длительности", () => {
  it("отчёты: мин, ч, д ч", () => {
    expect(formatDuration(12)).toBe("12 мин");
    expect(formatDuration(22 * 60)).toBe("22 ч");
    expect(formatDuration(27 * 60)).toBe("1 д 3 ч");
    expect(formatDuration(48 * 60)).toBe("2 д");
    expect(formatDuration(null)).toBe("—");
  });

  it("«Ждёт» в реестре", () => {
    expect(formatWait(12)).toBe("12 мин");
    expect(formatWait(49.9)).toBe("49 мин");
    expect(formatWait(83)).toBe("1 ч 23 мин");
    expect(formatWait(120)).toBe("2 ч");
    expect(formatWait(26 * 60)).toBe("1 д 2 ч");
  });
});

describe("прочее", () => {
  it("размер файла", () => {
    expect(formatBytes(1.8 * 1024 * 1024)).toBe("1,8 МБ");
    expect(formatBytes(640 * 1024)).toBe("640 КБ");
  });

  it("склонение", () => {
    expect(plural(1, ["заявка", "заявки", "заявок"])).toBe("заявка");
    expect(plural(3, ["заявка", "заявки", "заявок"])).toBe("заявки");
    expect(plural(5, ["заявка", "заявки", "заявок"])).toBe("заявок");
    expect(plural(11, ["заявка", "заявки", "заявок"])).toBe("заявок");
    expect(plural(21, ["заявка", "заявки", "заявок"])).toBe("заявка");
  });

  it("номер заявки в тексте", () => {
    expect(extractNumber("статус 2026-0147?")).toBe("2026-0147");
    expect(extractNumber("привет")).toBeNull();
  });

  it("инициалы", () => {
    expect(initials("Иван П.")).toBe("ИП");
    expect(initials("Ольга С.")).toBe("ОС");
  });

  it("маска телефона", () => {
    expect(formatPhoneInput("89000000041")).toBe("+7 900 000-00-41");
    expect(formatPhoneInput("900")).toBe("+7 900");
    expect(isCompletePhone("+7 900 000-00-41")).toBe(true);
    expect(isCompletePhone("+7 900 000")).toBe(false);
  });
});
