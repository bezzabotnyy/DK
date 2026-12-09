import { expect, test } from "@playwright/test";

import { AFTER_PHOTO, BEFORE_PHOTO, DEMO, GORNAYA, newSession, PASSWORD, uniqueEmail } from "./helpers";

/**
 * Сценарий 1 (SPEC §15): житель регистрируется → бот: категория, фото, место, комментарий → номер →
 * менеджер видит заявку в реестре за ≤ 60 с, проверяет, назначает → исполнитель берёт в работу;
 * «Отметить выполненной» неактивна без фото «После» → загружает фото → выполнено →
 * житель видит «Выполнена» и сообщение в боте.
 */
test("полный путь заявки: бот → АРМ менеджера → исполнитель → житель", async ({ browser }) => {
  // --- Житель: регистрация и чат-бот --------------------------------------------------------
  const resident = await newSession(browser, null, {
    geolocation: GORNAYA,
    permissions: ["geolocation"],
    viewport: { width: 1440, height: 900 },
  });
  const r = resident.page;
  await r.goto("/report");
  await expect(r).toHaveURL(/\/login\?next=%2Freport/);
  await r.getByRole("link", { name: "Зарегистрироваться" }).click();
  await r.getByLabel("Имя").fill("Тест Житель");
  await r.getByLabel("E-mail").fill(uniqueEmail("resident"));
  await r.getByLabel("Пароль").fill(PASSWORD);
  await r.getByLabel(/Согласен на обработку/).check();
  await r.getByRole("button", { name: "Зарегистрироваться" }).click();

  await expect(r).toHaveURL(/\/report$/);
  await expect(r.getByText("Согласие на обработку данных дано")).toBeVisible();
  await r.getByRole("group", { name: "Категория проблемы" }).getByRole("button", { name: "Яма" }).click();
  await expect(r.getByText("Пришлите фото проблемы")).toBeVisible();
  await r.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
  await expect(r.getByText(/Фото · \d/)).toBeVisible();
  await expect(r.getByText("Место определено по геопозиции:")).toBeVisible();
  await expect(r.getByText(/Горная/).first()).toBeVisible();
  await r.getByRole("button", { name: "Всё верно" }).click();
  await r.getByPlaceholder("Комментарий, если нужно").fill("Глубокая яма у подъезда");
  await r.getByPlaceholder("Комментарий, если нужно").press("Enter");
  await expect(r.getByText("Ваша заявка")).toBeVisible();
  await r.getByRole("button", { name: "Отправить заявку" }).click();
  const numberText = await r.getByTestId("request-number").textContent();
  const number = numberText?.replace("№", "").trim() ?? "";
  expect(number).toMatch(/^\d{4}-\d{4,}$/);
  await expect(r.getByText("Заявка принята")).toBeVisible();

  // --- Менеджер: реестр → проверка → назначение ---------------------------------------------
  const manager = await newSession(browser, DEMO.manager, { viewport: { width: 1440, height: 900 } });
  const m = manager.page;
  await m.goto("/arm/requests");
  const started = Date.now();
  await expect(m.getByRole("link", { name: number, exact: true })).toBeVisible({ timeout: 60_000 });
  expect(Date.now() - started).toBeLessThan(60_000);
  await m.getByRole("link", { name: number, exact: true }).click();
  await expect(m.getByRole("heading", { name: "Яма на дороге" })).toBeVisible();
  await m.getByRole("button", { name: "Подтвердить и показать на карте" }).click();
  await expect(m.getByText(/Проверена · \d\d:\d\d/)).toBeVisible();
  await expect(m.getByText("ООО «Чистый город»").first()).toBeVisible();
  await m.getByRole("button", { name: "Назначить", exact: true }).click();
  await expect(m.getByText(/Назначен \d\d\.\d\d/)).toBeVisible();
  await expect(m.getByText("Назначена").first()).toBeVisible();

  // --- Исполнитель: в работу → фото «После» → выполнено -------------------------------------
  const executor = await newSession(browser, DEMO.executorChisty, { viewport: { width: 390, height: 844 } });
  const e = executor.page;
  await e.goto("/executor");
  const card = e.getByTestId(`executor-card-${number}`);
  await expect(card).toBeVisible();
  await e.goto(`/executor/${number}`);
  await e.getByRole("button", { name: "Взять в работу" }).click();
  const complete = e.getByRole("button", { name: "Отметить выполненной" });
  await expect(complete).toBeVisible();
  await expect(complete).toBeDisabled();
  await expect(e.getByText("Сначала приложите фото «После»")).toBeVisible();
  await e.getByTestId("after-photo-input").setInputFiles(AFTER_PHOTO);
  await expect(complete).toBeEnabled({ timeout: 20_000 });
  await complete.click();
  await expect(e.getByText("Выполнена", { exact: true })).toBeVisible();

  // --- Житель: статус «Выполнена» в кабинете и сообщение в боте -----------------------------
  await r.goto(`/cabinet/${number}`);
  await expect(r.getByRole("heading", { name: "Яма на дороге" })).toBeVisible();
  await expect(r.getByText("Выполнена").first()).toBeVisible();
  await r.goto("/report");
  await expect(r.getByText(/Работы завершены/)).toBeVisible({ timeout: 20_000 });

  await resident.context.close();
  await manager.context.close();
  await executor.context.close();
});
