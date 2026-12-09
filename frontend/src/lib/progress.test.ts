import { describe, expect, it } from "vitest";

import { buildProgress, type ProgressSource } from "./progress";

const base: ProgressSource = {
  status: "NEW",
  created_at: "2026-11-28T06:12:00Z",
  category: { name: "Гололёд" },
};

const states = (r: ProgressSource) => buildProgress(r).map((s) => s.state);

describe("«Ход работ»", () => {
  it("новая, ждёт проверки: первый шаг текущий, остальные впереди", () => {
    const steps = buildProgress(base);
    expect(steps.map((s) => s.title)).toEqual([
      "Заявка отправлена",
      "Проверена менеджером",
      "Назначен исполнитель",
      "В работе",
      "Выполнена",
    ]);
    expect(states(base)).toEqual(["current", "pending", "pending", "pending", "pending"]);
    expect(steps[0]?.time).toBe("28.11, 09:12");
    expect(steps[0]?.note).toBe("категория «Гололёд», фото и место приложены");
    expect(steps[4]?.note).toBe("исполнитель приложит фото «После»");
    expect(steps[1]?.time).toBeNull();
  });

  it("в работе — как на макете 02_Cabinet", () => {
    const r: ProgressSource = {
      ...base,
      status: "IN_PROGRESS",
      verified_at: "2026-11-28T06:31:00Z",
      assigned_at: "2026-11-28T06:40:00Z",
      started_at: "2026-11-28T08:05:00Z",
      contractor_name: "МУП «Дорсервис»",
    };
    const steps = buildProgress(r);
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "done", "current", "pending"]);
    expect(steps[1]?.time).toBe("28.11, 09:31");
    expect(steps[2]?.note).toBe("МУП «Дорсервис»");
    expect(steps[3]?.time).toBe("28.11, 11:05");
    expect(steps[3]?.note).toBe("бригада выехала на место");
  });

  it("проверенная без исполнителя", () => {
    expect(states({ ...base, verified_at: "2026-11-28T06:31:00Z" })).toEqual([
      "done",
      "current",
      "pending",
      "pending",
      "pending",
    ]);
  });

  it("выполненная — все шаги пройдены", () => {
    const r: ProgressSource = {
      ...base,
      status: "DONE",
      verified_at: "2026-11-28T06:31:00Z",
      assigned_at: "2026-11-28T06:40:00Z",
      started_at: "2026-11-28T08:05:00Z",
      done_at: "2026-11-28T10:05:00Z",
    };
    expect(states(r)).toEqual(["done", "done", "done", "done", "done"]);
  });

  it("отклонённая — шаг «Отклонена» с причиной", () => {
    const r: ProgressSource = {
      ...base,
      status: "REJECTED",
      rejected_at: "2026-11-28T07:00:00Z",
      reject_reason_label: "Повтор другой заявки",
    };
    const steps = buildProgress(r);
    expect(steps.map((s) => s.key)).toEqual(["sent", "rejected"]);
    expect(steps[1]?.state).toBe("rejected");
    expect(steps[1]?.note).toBe("причина: Повтор другой заявки");
  });

  it("компактный вариант для телефона", () => {
    expect(buildProgress(base, { compact: true })[0]?.note).toBe("фото и место приложены");
  });
});
