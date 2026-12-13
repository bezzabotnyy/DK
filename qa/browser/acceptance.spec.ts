import { expect, test } from "@playwright/test";
import { BEFORE_PHOTO, DEMO, GORNAYA, newSession, PASSWORD, registerApi, uniqueEmail } from "../e2e/helpers";

test("справка, согласие при регистрации и смена пароля жителя", async ({ page }) => {
  await page.goto("/how-it-works");
  await expect(page.getByRole("heading", { name: "Как это работает" })).toBeVisible();
  await page.getByRole("link", { name: "Узнать статус по номеру" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/status");
  await page.goto("/qa-unknown-page");
  await expect(page.getByText("Страница не найдена")).toBeVisible();
  await page.getByRole("link", { name: "На карту работ" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/");

  await page.goto("/register");
  const popup = page.waitForEvent("popup");
  await page.locator('form a[href="/privacy"]').click();
  const policy = await popup;
  await expect(policy.getByRole("heading", { name: "Политика обработки персональных данных" })).toBeVisible();
  await policy.close();
  const email = uniqueEmail("qa-form");
  const updatedPassword = PASSWORD + "-qa";
  await page.getByLabel("Имя", { exact: true }).fill("Тест формы");
  await page.getByLabel("E-mail").fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page.getByRole("alert")).toContainText("Без согласия");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/cabinet");

  await page.goto("/change-password");
  await page.getByLabel("Текущий пароль").fill(PASSWORD);
  await page.getByLabel("Новый пароль", { exact: true }).fill(updatedPassword);
  await page.getByLabel("Повторите новый пароль").fill(updatedPassword);
  await page.getByRole("button", { name: "Сохранить пароль" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/cabinet");
  const login = await page.request.post("/api/auth/login", { data: { email, password: updatedPassword } });
  expect(login.status()).toBe(200);
});

test("интерактивное описание API открывает операции без сети", async ({ page }) => {
  await page.goto("/api/docs");
  await expect(page.locator("#swagger-ui .opblock").first()).toBeVisible({ timeout: 5000 });
});

test("недоступная подложка: видны предупреждение, масштаб и метки", async ({ page }) => {
  await page.route("https://tile.openstreetmap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.getByText("Подложка карты недоступна", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.getByRole("button", { name: "Приблизить" }).first().click();
  await expect(page.locator(".leaflet-marker-pane .leaflet-marker-icon").first()).toBeVisible();
});

test("потерянный ответ: повтор после перезагрузки возвращает одну заявку", async ({ browser }) => {
  const { page, context } = await newSession(browser, null, { viewport: { width: 360, height: 800 } });
  const { token } = await registerApi(context.request, uniqueEmail("qa-retry"), "Тест повтора");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition: (_ok: unknown, denied: () => void) => denied(),
    } });
  });
  await page.goto("/report");
  await page.getByRole("group", { name: "Категория проблемы" }).getByRole("button", { name: "Яма" }).click();
  await page.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
  await page.getByRole("button", { name: "Указать на карте" }).click();
  await page.locator(".leaflet-container").last().click({ position: { x: 120, y: 120 } });
  await page.getByRole("button", { name: "Готово", exact: true }).click();
  await page.getByRole("button", { name: "Пропустить" }).click();
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(response.url).pathname === "/api/requests" && response.status === 201) {
        throw new TypeError("Ответ потерян после записи");
      }
      return response;
    };
  });
  await page.getByRole("button", { name: "Отправить заявку" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  const headers = { Authorization: "Bearer " + token };
  const first = await (await context.request.get("/api/requests/my", { headers })).json();
  expect(first.total).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: "Отправить заявку" }).click();
  await expect(page.getByTestId("request-number")).toContainText(first.items[0].number);
  const own = await (await context.request.get("/api/requests/my", { headers: { Authorization: "Bearer " + token } })).json();
  expect(own.total).toBe(1);
  await context.close();
});

test("T01, T02, T09: вход через форму и рабочие места", async ({ browser }) => {
  for (const [email, path] of [[DEMO.resident, "/cabinet"], [DEMO.manager, "/arm/requests"],
    [DEMO.executorDorservis, "/executor"], [DEMO.admin, "/arm/requests"]]) {
    const { page, context } = await newSession(browser, null);
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(email);
    if (email === DEMO.resident) {
      await page.getByLabel("Пароль").fill("invalid");
      await page.getByRole("button", { name: "Войти" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await page.getByLabel("Пароль").fill(PASSWORD);
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page).toHaveURL(url => url.pathname === path);
    if (email === DEMO.admin || email === DEMO.manager) {
      const routes = [
        ["/arm/map", "Карта заявок"], ["/arm/contractors", "Исполнители и улицы"], ["/arm/reports", "Отчёт по заявкам"],
      ];
      if (email === DEMO.admin) routes.push(["/arm/users", "Пользователи и роли"], ["/arm/settings", "Настройки"]);
      for (const [url, title] of routes) {
        await page.goto(url);
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
      }
    }
    await context.close();
  }
});

test("T03, T05, T06: десять отправок из бота в открытый реестр", async ({ browser }) => {
  const resident = await newSession(browser, null, { geolocation: GORNAYA, permissions: ["geolocation"] });
  const { token } = await registerApi(resident.context.request, uniqueEmail("qa-series"), "Тест серии");
  const manager = await newSession(browser, DEMO.manager);
  const r = resident.page;
  const m = manager.page;
  await m.goto("/arm/requests");
  await expect(m.getByRole("heading", { name: "Заявки", exact: true })).toBeVisible();
  await r.goto("/report");
  const samples = [];
  for (let i = 0; i < 10; i++) {
    await r.getByRole("group", { name: "Категория проблемы" }).getByRole("button", { name: "Яма" }).click();
    await expect(r.getByText("Пришлите фото проблемы")).toBeVisible();
    await expect(r.getByRole("button", { name: "Отправить заявку" })).toHaveCount(0);
    await r.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
    await r.getByRole("button", { name: "Всё верно" }).click();
    const comment = "Проверка передачи " + (i + 1);
    await r.getByPlaceholder("Комментарий, если нужно").fill(comment);
    await r.getByPlaceholder("Комментарий, если нужно").press("Enter");
    const start = performance.now();
    await r.getByRole("button", { name: "Отправить заявку" }).click();
    const number = (await r.getByTestId("request-number").innerText()).replace("№", "").trim();
    const link = m.getByRole("link", { name: number, exact: true });
    await expect(link).toBeVisible({ timeout: 60_000 });
    const ms = Math.round(performance.now() - start);
    const detail = await (await manager.context.request.get("/api/arm/requests/" + number, {
      headers: { Authorization: "Bearer " + manager.token },
    })).json();
    const suggested = detail.suggestion.contractor;
    expect(suggested.name).toContain("Чистый город");
    expect(detail.comment).toBe(comment);
    expect(detail.lat).toBeCloseTo(GORNAYA.latitude, 4);
    expect(detail.lon).toBeCloseTo(GORNAYA.longitude, 4);
    expect(detail.photos_before).toHaveLength(1);
    expect(ms).toBeLessThanOrEqual(60_000);
    const headers = { Authorization: "Bearer " + manager.token };
    const url = "/api/arm/requests/" + number;
    expect((await manager.context.request.post(url + "/verify", { headers })).ok()).toBeTruthy();
    expect((await manager.context.request.post(url + "/assign", { headers, data: { contractor_id: suggested.id } })).ok()).toBeTruthy();
    const assigned = await (await manager.context.request.get(url, { headers })).json();
    samples.push({ number, ms, assignmentMs: Date.parse(assigned.first_assigned_at) - Date.parse(assigned.created_at) });
    if (i < 9) await r.getByRole("button", { name: "Новая заявка", exact: true }).click();
  }
  const own = await (await resident.context.request.get("/api/requests/my", { headers: { Authorization: "Bearer " + token } })).json();
  expect(own.total).toBe(10);
  expect(new Set(samples.map(s => s.number)).size).toBe(10);
  console.log("M1", JSON.stringify(samples));
  await resident.context.close();
  await manager.context.close();
});

test("карта 360 px: время появления данных без внешних тайлов", async ({ browser }) => {
  const times = [];
  for (let i = 0; i < 3; i++) {
    const { context, page } = await newSession(browser, null, { viewport: { width: 360, height: 800 } });
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.name));
    const start = performance.now();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator(".leaflet-marker-pane .leaflet-marker-icon").first().waitFor();
    times.push(Math.round(performance.now() - start));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
    expect(errors).toEqual([]);
    await context.close();
  }
  console.log("MAP_MARKERS_MS", JSON.stringify(times));
  expect(Math.max(...times)).toBeLessThanOrEqual(3000);
});
