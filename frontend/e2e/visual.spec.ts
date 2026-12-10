import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { DEMO, loginApi, newSession, userId } from "./helpers";

/**
 * Скриншоты всех 11 экранов на ширинах макетов (с демо-данными) → docs/screenshots/.
 * Их сравнивают с design/png/ глазами; пиксельного совпадения не требуется.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, "..", "..", "docs", "screenshots");

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800); // тайлы карты и шрифты
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
}

function botDraft(step: "location" | "done", number?: string) {
  const location = {
    lat: 57.77403,
    lon: 40.93992,
    address: "проспект Мира, 12",
    note: step === "done" ? "у остановки «Площадь Мира»" : "",
    source: "gps",
    inCity: true,
    approximate: false,
  };
  return {
    step,
    consent: true,
    category: { id: "x", name: "Гололёд" },
    photos: [{ id: "visual-photo", name: "photo.jpg", size: 1_887_437 }],
    location,
    geo: "resolved",
    locationConfirmed: step === "done",
    comment: step === "done" ? "Скользко у остановки" : null,
    commentDone: step === "done",
    result: step === "done" ? { number, at: new Date().toISOString() } : null,
    error: null,
  };
}

test.describe.configure({ mode: "serial" });

test("01 Main — карта работ (компьютер)", async ({ browser }) => {
  const s = await newSession(browser, null, { viewport: DESKTOP });
  await s.page.goto("/");
  await expect(s.page.getByRole("heading", { name: "Работы рядом" })).toBeVisible();
  await shot(s.page, "01_Main");
  await s.context.close();
});

test("02 Cabinet — личный кабинет (компьютер)", async ({ browser }) => {
  const s = await newSession(browser, DEMO.resident, { viewport: DESKTOP });
  await s.page.goto("/cabinet/2026-0147");
  await expect(s.page.getByText("Ход работ")).toBeVisible();
  await shot(s.page, "02_Cabinet");
  await s.context.close();
});

test("03 MobileMap — карта (телефон)", async ({ browser }) => {
  const s = await newSession(browser, null, { viewport: PHONE });
  await s.page.goto("/");
  await expect(s.page.getByText(/Работы рядом ·/)).toBeVisible();
  await shot(s.page, "03_MobileMap");
  await s.context.close();
});

test("04 MobileCabinet — мои заявки (телефон)", async ({ browser }) => {
  const s = await newSession(browser, DEMO.resident, { viewport: PHONE });
  await s.page.goto("/cabinet");
  await expect(s.page.getByRole("heading", { name: /Мои заявки/ })).toBeVisible();
  await shot(s.page, "04_MobileCabinet");
  await s.context.close();
});

test("05 MobileRequest — карточка заявки (телефон)", async ({ browser }) => {
  const s = await newSession(browser, DEMO.resident, { viewport: PHONE });
  await s.page.goto("/cabinet/2026-0147");
  await expect(s.page.getByText("Ход работ")).toBeVisible();
  await shot(s.page, "05_MobileRequest");
  await s.context.close();
});

test("06 Chatbot — новая заявка (телефон)", async ({ browser }) => {
  const s = await newSession(browser, DEMO.resident, { viewport: PHONE });
  // Черновик бота хранится под id пользователя
  const id = await userId(s.context.request, s.token!);
  await s.page.addInitScript(([key, draft]) => sessionStorage.setItem(key as string, JSON.stringify(draft)), [
    `dk-bot-draft:${id}`,
    botDraft("location"),
  ] as const);
  await s.page.goto("/report");
  await expect(s.page.getByText("Место определено по геопозиции:")).toBeVisible();
  await s.page.getByText("Место определено по геопозиции:").scrollIntoViewIfNeeded();
  await shot(s.page, "06_Chatbot");
  await s.context.close();
});

test("07 ChatbotDone — заявка принята и статусы (телефон)", async ({ browser }) => {
  const s = await newSession(browser, DEMO.resident, { viewport: PHONE });
  // Черновик бота хранится под id пользователя
  const id = await userId(s.context.request, s.token!);
  await s.page.addInitScript(([key, draft]) => sessionStorage.setItem(key as string, JSON.stringify(draft)), [
    `dk-bot-draft:${id}`,
    botDraft("done", "2026-0147"),
  ] as const);
  await s.page.goto("/report");
  await expect(s.page.getByText("Заявка принята")).toBeVisible();
  await s.page.getByText("Заявка принята").scrollIntoViewIfNeeded();
  await shot(s.page, "07_ChatbotDone");
  await s.context.close();
});

test("08 ArmRegistry — реестр заявок", async ({ browser }) => {
  const s = await newSession(browser, DEMO.manager, { viewport: DESKTOP });
  await s.page.goto("/arm/requests");
  await expect(s.page.getByRole("link", { name: "Проверить" }).first()).toBeVisible();
  await shot(s.page, "08_ArmRegistry");
  await s.context.close();
});

test("09 ArmCard — карточка заявки", async ({ browser, request }) => {
  const token = await loginApi(request, DEMO.manager);
  const list = (await (
    await request.get("/api/arm/requests", {
      headers: { Authorization: `Bearer ${token}` },
      params: { status: "new", verified: "false", sort: "created_asc" },
    })
  ).json()) as { items: { number: string; suggested_contractor: unknown }[] };
  const target = list.items.find((i) => i.suggested_contractor) ?? list.items[0];
  expect(target).toBeTruthy();
  const s = await newSession(browser, DEMO.manager, { viewport: DESKTOP });
  await s.page.goto(`/arm/requests/${target!.number}`);
  await expect(s.page.getByText("1. Проверка")).toBeVisible();
  await shot(s.page, "09_ArmCard");
  await s.context.close();
});

test("10 ArmExecutor — АРМ исполнителя (телефон)", async ({ browser }) => {
  const s = await newSession(browser, DEMO.executorDorservis, { viewport: PHONE });
  await s.page.goto("/executor");
  await s.page.getByRole("tab", { name: /В работе/ }).click();
  await expect(s.page.getByRole("button", { name: "Отметить выполненной" }).first()).toBeVisible();
  await shot(s.page, "10_ArmExecutor");
  await s.context.close();
});

test("11 ArmReports — отчёты администратора", async ({ browser }) => {
  const s = await newSession(browser, DEMO.admin, { viewport: DESKTOP });
  await s.page.goto("/arm/reports");
  await expect(s.page.getByText("Заявки по категориям")).toBeVisible();
  await shot(s.page, "11_ArmReports");
  await s.context.close();
});
