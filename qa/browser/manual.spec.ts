import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { BEFORE_PHOTO, DEMO, newSession, PASSWORD, registerApi, uniqueEmail, botStorage } from "../e2e/helpers";

async function freshCard(browser: Browser) {
  const resident = await newSession(browser, null);
  const auth = await registerApi(resident.context.request, uniqueEmail(), "Тест формы");
  const category = (await (await resident.context.request.get("/api/public/categories")).json()).find((c: {code: string}) => c.code === "pothole");
  const result = await resident.context.request.post("/api/requests", {
    headers: { Authorization: "Bearer " + auth.token },
    multipart: { category_id: category.id, lat: "57.76372", lon: "40.93452", address: "ул. Горная", location_source: "map", pd_consent: "true",
      photos: { name: "before.jpg", mimeType: "image/jpeg", buffer: readFileSync(BEFORE_PHOTO) } },
  });
  expect(result.status()).toBe(201);
  const { number } = await result.json();
  await resident.context.close();
  return number as string;
}

async function editComment(page: Page) {
  const field = page.getByRole("dialog").locator("textarea");
  await field.click();
  for (const char of "Проверка ввода") {
    await page.keyboard.type(char);
    await expect(field).toBeFocused({ timeout: 1000 });
  }
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.insertText("текст ");
  await expect(field).toHaveValue("Птекст роверка ввод");
}

test("009 менеджер редактирует комментарий отклонения", async ({ browser }) => {
  const number = await freshCard(browser);
  const { page, context, token } = await newSession(browser, DEMO.manager);
  await page.goto("/arm/requests/" + number);
  await page.getByRole("button", { name: "Отклонить", exact: true }).click();
  await editComment(page);
  await page.getByRole("dialog").getByRole("button", { name: "Отклонить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const card = await (await context.request.get("/api/arm/requests/" + number, { headers: { Authorization: "Bearer " + token } })).json();
  expect(card.reject_comment).toBe("Птекст роверка ввод");
  expect(card.status).toBe("REJECTED");
  expect(card.events).toContainEqual(expect.objectContaining({
    action: "rejected", data: expect.objectContaining({ comment: card.reject_comment }),
  }));
  await context.close();
});

test("012 ссылка исполнителя, вход, смена временного пароля и отказ", async ({ browser }) => {
  const number = await freshCard(browser);
  const target = "/executor/" + number;
  const manager = await newSession(browser, DEMO.manager);
  const headers = { Authorization: "Bearer " + manager.token };
  const path = "/api/arm/requests/" + number;
  expect((await manager.context.request.post(path + "/verify", { headers })).ok()).toBeTruthy();
  const card = await (await manager.context.request.get(path, { headers })).json();
  const contractor_id = card.suggestion.contractor.id;
  expect((await manager.context.request.post(path + "/assign", { headers, data: { contractor_id } })).ok()).toBeTruthy();
  const assigned = await newSession(browser, DEMO.executorChisty);
  await assigned.page.goto(target);
  await expect(assigned.page.getByTestId("executor-card-" + number)).toBeVisible();
  await expect(assigned.page.getByRole("link", { name: "Все заявки" })).toBeVisible();
  const inbox = await assigned.context.request.get("/api/notifications", {
    headers: { Authorization: "Bearer " + assigned.token },
  });
  expect((await inbox.json()).items).toContainEqual(expect.objectContaining({ link: target }));
  await assigned.page.getByRole("link", { name: "Все заявки" }).click();
  await assigned.page.getByRole("button", { name: /^Уведомления/ }).click();
  await assigned.page.getByText("Новая заявка № " + number, { exact: true }).click();
  await expect(assigned.page).toHaveURL(url => url.pathname === target);
  const other = await newSession(browser, DEMO.executorSever);
  await other.page.goto(target);
  const denied = await other.context.request.get("/api" + target.replace("/executor/", "/executor/requests/"), { headers: { Authorization: "Bearer " + other.token } });
  expect(denied.status()).toBe(404);
  const missing = await other.context.request.get("/api/executor/requests/2000-999999", {
    headers: { Authorization: "Bearer " + other.token },
  });
  expect(missing.status()).toBe(404);
  await expect(other.page.getByTestId("executor-card-" + number)).toHaveCount(0);

  const admin = await newSession(browser, DEMO.admin);
  const email = uniqueEmail("qa-staff");
  const created = await admin.context.request.post("/api/admin/users", { headers: { Authorization: "Bearer " + admin.token },
    data: { email, full_name: "Тест перехода", role: "executor", contractor_id, password: PASSWORD } });
  expect(created.status()).toBe(201);
  const { page, context } = await newSession(browser, null);
  await page.goto(target);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Пароль").fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByLabel("Текущий пароль").fill(PASSWORD);
  await page.getByLabel("Новый пароль", { exact: true }).fill(PASSWORD + "-new");
  await page.getByLabel("Повторите новый пароль").fill(PASSWORD + "-new");
  await page.getByRole("button", { name: "Сохранить пароль" }).click();
  await expect(page).toHaveURL(url => url.pathname === target);
  await page.getByRole("button", { name: "Не могу выполнить" }).click();
  await editComment(page);
  await page.getByRole("button", { name: "Отправить менеджеру" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/executor");
  const afterDecline = await assigned.context.request.get("/api/executor/requests/" + number, {
    headers: { Authorization: "Bearer " + assigned.token },
  });
  expect(afterDecline.status()).toBe(404);
  await assigned.page.getByRole("link", { name: "Все заявки" }).click();
  await assigned.page.getByRole("button", { name: /^Уведомления/ }).click();
  await assigned.page.getByText("Новая заявка № " + number, { exact: true }).click();
  await expect(assigned.page.getByText("Заявка не найдена", { exact: true })).toBeVisible();
  await expect(assigned.page.getByTestId("executor-card-" + number)).toHaveCount(0);
  for (const ctx of [context, admin.context, assigned.context, other.context, manager.context]) await ctx.close();
});

test("012 открытие пути из полученного письма Mailpit", async ({ browser }) => {
  const target = process.env.QA_MAIL_PATH;
  test.skip(!target, "Нужен путь из письма выделенного стенда");
  const { page, context } = await newSession(browser, null);
  await page.goto(target!);
  await page.getByLabel("E-mail").fill(process.env.QA_MAIL_ROLE === "dorservis" ? DEMO.executorDorservis : DEMO.executorChisty);
  await page.getByLabel("Пароль").fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page).toHaveURL(url => url.pathname === target);
  await expect(page.getByTestId("executor-card-" + target!.split("/").pop())).toBeVisible();
  await expect(page.getByRole("link", { name: "Все заявки" })).toBeVisible();
  await context.close();
});

test("010 и 011 уточнение адреса, гонка ответов и очистка черновика", async ({ browser }) => {
  const { page, context } = await newSession(browser, null, { viewport: { width: 390, height: 844 } });
  await registerApi(context.request, uniqueEmail("qa-draft"), "Тест черновика");
  await page.addInitScript(() => Object.defineProperty(navigator, "geolocation", { value: {
    getCurrentPosition: (_ok: unknown, denied: () => void) => denied(),
  } }));
  await page.goto("/");
  await page.goto("/report");
  const category = page.getByRole("button", { name: "Яма", exact: true });
  const cancel = page.getByRole("button", { name: "Отменить создание заявки" });
  await category.click();
  page.once("dialog", dialog => dialog.accept());
  await cancel.click();
  await expect(page).toHaveURL(url => url.pathname === "/");
  await page.goto("/report");
  await category.click();
  await page.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
  const pick = page.getByRole("button", { name: "Указать на карте" });
  await expect(pick).toBeVisible();
  await page.getByRole("button", { name: "Закрыть чат-бот" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/");
  await page.goto("/report");
  await expect(pick).toBeVisible();

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  let last: URL | undefined;
  await page.route("**/api/geo/reverse?*", async route => {
    const index = ++calls;
    const url = new URL(route.request().url());
    last = url;
    if (index === 1) await gate;
    await route.fulfill({ json: { lat: Number(url.searchParams.get("lat")), lon: Number(url.searchParams.get("lon")),
      label: index === 1 ? "ул. Горная" : "ул. Советская", source: "offline", approximate: true, in_city: true } });
  });
  await pick.click();
  await expect.poll(() => calls).toBe(1);
  await page.getByRole("dialog").locator(".leaflet-container").click({ position: { x: 125, y: 120 } });
  const address = page.getByLabel("Адрес выбранной точки");
  await expect(address).toHaveValue("ул. Советская");
  release();
  await address.fill("ул. Свердлова");
  await page.getByRole("button", { name: "Готово", exact: true }).click();
  await expect(page.getByText("ул. Свердлова", {exact: true}).first()).toBeVisible();
  await page.getByPlaceholder("Комментарий, если нужно").fill("Двор");
  await page.getByPlaceholder("Комментарий, если нужно").press("Enter");
  await expect(page.getByText("Ваша заявка")).toBeVisible();
  const draft = await page.evaluate(() => JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith("dk-bot-draft"))!)!));
  expect(draft.location.lat).toBeCloseTo(Number(last!.searchParams.get("lat")), 5);
  expect(draft.location.lon).toBeCloseTo(Number(last!.searchParams.get("lon")), 5);
  page.once("dialog", dialog => dialog.dismiss());
  await cancel.click();
  await expect(page.getByText("Ваша заявка")).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await cancel.click();
  await expect(page).toHaveURL(url => url.pathname === "/");
  await expect.poll(() => botStorage(page)).toEqual({ drafts: [], photos: [] });
  await page.goto("/report");
  await expect(category).toBeVisible();
  await page.reload();
  await expect(category).toBeVisible();
  await expect(page.getByText("Ваша заявка")).toHaveCount(0);
  await category.click();
  await page.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
  await expect(pick).toBeVisible();
  const next = await page.evaluate(() => JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith("dk-bot-draft"))!)!));
  expect(next.submissionId).toBeTruthy();
  expect(next.submissionId).not.toBe(draft.submissionId);
  expect(next.location).toBeNull();
  expect(next.comment).toBeNull();
  await page.getByRole("button", { name: "Убрать фото" }).click();
  await expect.poll(async () => (await botStorage(page)).photos).toEqual([]);
  page.once("dialog", dialog => dialog.accept());
  await cancel.click();
  await expect(page).toHaveURL(url => url.pathname === "/");
  await expect.poll(() => botStorage(page)).toEqual({ drafts: [], photos: [] });
  await context.close();
});

test("009 остальные окна администратора сохраняют фокус и закрываются по Escape", async ({ browser }) => {
  const { page, context } = await newSession(browser, DEMO.admin);
  for (const [path, button, label] of [
    ["/arm/users", "Создать сотрудника", "Имя"],
    ["/arm/contractors", "Добавить", "Название"],
  ]) {
    await page.goto(path);
    const trigger = page.getByRole("button", { name: button, exact: true }).first();
    await trigger.click();
    const dialog = page.getByRole("dialog");
    const input = dialog.getByLabel(label, { exact: true });
    await input.click();
    await page.keyboard.type("Тест поля");
    await expect(input).toHaveValue("Тест поля");
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await context.close();
});

test("011 IndexedDB: ошибка второго файла сохраняет только ранее принятые фото", async ({ browser }) => {
  const { page, context } = await newSession(browser, DEMO.resident);
  const input = page.getByTestId("bot-photo-input");
  await page.goto("/report");
  await page.getByRole("group", { name: "Категория проблемы" }).getByRole("button", { name: "Яма" }).click();
  await input.setInputFiles(BEFORE_PHOTO);
  await expect(page.getByRole("button", { name: "Убрать фото" })).toBeVisible();
  const original = await botStorage(page);
  expect(original.photos).toHaveLength(1);
  await input.setInputFiles([
    { name: "valid.jpg", mimeType: "image/jpeg", buffer: readFileSync(BEFORE_PHOTO) },
    { name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("QA") },
  ]);
  await expect(page.getByRole("alert").filter({ hasText: "Это не фото" })).toBeVisible();
  expect(await botStorage(page)).toEqual(original);
  await input.setInputFiles(BEFORE_PHOTO);
  await expect.poll(async () => (await botStorage(page)).photos.length).toBe(2);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Отменить создание заявки" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/");
  await expect.poll(() => botStorage(page)).toEqual({ drafts: [], photos: [] });
  await context.close();
});

test("011 при отправке отмена скрыта, при неопределённом исходе очищается только черновик", async ({ browser }) => {
  const { page, context, token } = await newSession(browser, DEMO.resident);
  const ownNumbers = async () => {
    const response = await context.request.get("/api/requests/my", {
      headers: { Authorization: "Bearer " + token },
    });
    expect(response.ok()).toBeTruthy();
    const data = await response.json();
    return data.items.map((item: { number: string }) => item.number);
  };
  const existing = await ownNumbers();
  expect(existing.length).toBeGreaterThan(0);
  await page.addInitScript(() => Object.defineProperty(navigator, "geolocation", { value: {
    getCurrentPosition: (_ok: unknown, denied: () => void) => denied(),
  } }));
  await page.goto("/report");
  await page.getByRole("group", { name: "Категория проблемы" }).getByRole("button", { name: "Яма" }).click();
  await page.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
  await page.getByRole("button", { name: "Указать на карте" }).click();
  await page.getByLabel("Адрес выбранной точки").fill("ул. Горная");
  await page.getByRole("button", { name: "Готово", exact: true }).click();
  await page.getByRole("button", { name: "Пропустить" }).click();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/requests", async route => {
    await gate;
    await route.abort();
  });
  const pending = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/api/requests"));
  await page.getByRole("button", { name: "Отправить заявку" }).click();
  await pending;
  await expect(page.getByRole("button", { name: /Отменить создание|Очистить черновик/ })).toHaveCount(0);
  release();
  const discard = page.getByRole("button", { name: "Очистить черновик" });
  await expect(discard).toBeVisible();
  let warning = "";
  page.once("dialog", async dialog => {
    warning = dialog.message();
    await dialog.accept();
  });
  await discard.click();
  expect(warning).toContain("Сохранённая заявка останется");
  await expect.poll(() => botStorage(page)).toEqual({ drafts: [], photos: [] });
  expect(await ownNumbers()).toEqual(existing);
  await context.close();
});
