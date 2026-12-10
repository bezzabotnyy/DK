import { expect, test, type Page } from "@playwright/test";

import {
  BEFORE_PHOTO,
  botStorage,
  GORNAYA,
  loginApi,
  newSession,
  PASSWORD,
  registerApi,
  uniqueEmail,
} from "./helpers";

/**
 * Черновик чат-бота не должен переходить к другому жителю той же вкладки:
 * ни фото и адрес, ни согласие на обработку ПД (152-ФЗ).
 * Житель B — демо-пользователь resident4@dk.local без согласия на ПД.
 */
const RESIDENT_WITHOUT_CONSENT = "resident4@dk.local";
const DESKTOP = { width: 1440, height: 900 };
const COMMENT = "Глубокая яма у подъезда";

/** Житель A проходит бота до сводки (заявку не отправляет). */
async function fillBotDraft(page: Page): Promise<void> {
  await page.goto("/report");
  await expect(page.getByText("Согласие на обработку данных дано")).toBeVisible();
  await page.getByRole("group", { name: "Категория проблемы" }).getByRole("button", { name: "Яма" }).click();
  await page.getByTestId("bot-photo-input").setInputFiles(BEFORE_PHOTO);
  await expect(page.getByText(/Фото · \d/)).toBeVisible();
  await page.getByRole("button", { name: "Всё верно" }).click();
  await page.getByPlaceholder("Комментарий, если нужно").fill(COMMENT);
  await page.getByPlaceholder("Комментарий, если нужно").press("Enter");
  await expect(page.getByText("Ваша заявка")).toBeVisible();
}

/** Бот пуст и начинается с шага согласия: от черновика A ничего не осталось. */
async function expectEmptyBotWithConsentStep(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/report$/);
  await expect(page.getByText(/мне нужно ваше согласие на обработку персональных данных/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Согласен" })).toBeVisible();
  await expect(page.getByText("Согласие на обработку данных дано")).toHaveCount(0);
  await expect(page.getByText("Что случилось? Выберите категорию.")).toHaveCount(0);
  await expect(page.getByText(/Фото · \d/)).toHaveCount(0);
  await expect(page.getByText(COMMENT)).toHaveCount(0);
  await expect(page.getByText("Ваша заявка")).toHaveCount(0);
}

test("житель A проходит бота и выходит — у жителя B бот пустой и начинается с согласия", async ({
  browser,
}) => {
  const { context, page } = await newSession(browser, null, {
    geolocation: GORNAYA,
    permissions: ["geolocation"],
    viewport: DESKTOP,
  });
  const alice = await registerApi(context.request, uniqueEmail("alice"), "Алиса Тест");
  await fillBotDraft(page);

  // Черновик и фото A лежат в браузере под её id
  const stored = await botStorage(page);
  expect(stored.drafts).toEqual([`dk-bot-draft:${alice.id}`]);
  expect(stored.photos).toHaveLength(1);
  expect(stored.photos[0]).toMatch(new RegExp(`^${alice.id}/`));

  // Выход через меню пользователя — черновик и фото удаляются
  await page.getByRole("button", { name: "Алиса Тест" }).click();
  await page.getByRole("menuitem", { name: "Выйти" }).click();
  await expect(page.getByRole("link", { name: "Войти" })).toBeVisible();
  await expect.poll(() => botStorage(page)).toEqual({ drafts: [], photos: [] });

  // Входит житель B в той же вкладке
  await page.goto("/login?next=%2Freport");
  await page.getByLabel("E-mail").fill(RESIDENT_WITHOUT_CONSENT);
  await page.getByLabel("Пароль").fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  await expectEmptyBotWithConsentStep(page);
  expect((await botStorage(page)).photos).toEqual([]);

  await context.close();
});

test("смена жителя без выхода: черновик предыдущего удаляется при входе нового", async ({ browser }) => {
  const { context, page } = await newSession(browser, null, {
    geolocation: GORNAYA,
    permissions: ["geolocation"],
    viewport: DESKTOP,
  });
  const alice = await registerApi(context.request, uniqueEmail("alice"), "Алиса Тест");
  await fillBotDraft(page);
  expect((await botStorage(page)).drafts).toEqual([`dk-bot-draft:${alice.id}`]);

  // B входит в этой же вкладке, не выходя из сессии A (новая refresh-cookie заменяет старую)
  await loginApi(context.request, RESIDENT_WITHOUT_CONSENT);
  await page.goto("/report");
  await expectEmptyBotWithConsentStep(page);
  await expect
    .poll(() => botStorage(page))
    .toEqual({ drafts: expect.not.arrayContaining([`dk-bot-draft:${alice.id}`]), photos: [] });

  await context.close();
});
