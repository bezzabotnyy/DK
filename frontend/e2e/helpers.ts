import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PASSWORD = "demo12345";

export const DEMO = {
  resident: "resident@dk.local",
  manager: "manager@dk.local",
  admin: "admin@dk.local",
  executorDorservis: "executor@dk.local",
  executorSever: "executor2@dk.local",
  executorChisty: "executor3@dk.local",
};

/** ул. Горная — закреплена за ООО «Чистый город» без автоназначения. */
export const GORNAYA = { latitude: 57.76372, longitude: 40.93452 };

/** Вход через API: refresh-cookie попадает в контекст браузера, страница подхватывает сессию сама. */
export async function loginApi(
  request: APIRequestContext,
  email: string,
  password = PASSWORD,
): Promise<string> {
  const response = await request.post("/api/auth/login", { data: { email, password } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as { access_token: string };
  return body.access_token;
}

export async function newSession(
  browser: Browser,
  email: string | null,
  options: Parameters<Browser["newContext"]>[0] = {},
): Promise<{ context: BrowserContext; page: Page; token: string | null }> {
  const context = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8080",
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    ...options,
  });
  const page = await context.newPage();
  const token = email ? await loginApi(context.request, email) : null;
  return { context, page, token };
}

/** Нет горизонтальной прокрутки (SPEC §14: адаптив от 360 px). */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth - doc.clientWidth;
  });
  expect(overflow, "горизонтальная прокрутка").toBeLessThanOrEqual(1);
}

/** Фото для загрузки (сгенерированы тем же кодом, что и демо-заглушки бэкенда). */
export const BEFORE_PHOTO = path.join(__dirname, "fixtures", "before.jpg");
export const AFTER_PHOTO = path.join(__dirname, "fixtures", "after.jpg");

/** Регистрация жителя через API: refresh-cookie попадает в контекст, страница подхватит сессию. */
export async function registerApi(
  request: APIRequestContext,
  email: string,
  fullName: string,
): Promise<{ id: string; token: string }> {
  const response = await request.post("/api/auth/register", {
    data: { email, password: PASSWORD, full_name: fullName, pd_consent: true },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = (await response.json()) as { access_token: string; user: { id: string } };
  return { id: body.user.id, token: body.access_token };
}

/** id текущего пользователя по access-токену. */
export async function userId(request: APIRequestContext, token: string): Promise<string> {
  const response = await request.get("/api/auth/me", { headers: { Authorization: `Bearer ${token}` } });
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { id: string }).id;
}

/** Что чат-бот хранит в браузере: ключи черновиков (sessionStorage) и ключи фото (IndexedDB dk-bot). */
export async function botStorage(page: Page): Promise<{ drafts: string[]; photos: string[] }> {
  return page.evaluate(async () => {
    const drafts = Object.keys(sessionStorage).filter((k) => k.startsWith("dk-bot-draft"));
    const photos = await new Promise<string[]>((resolve) => {
      const open = indexedDB.open("dk-bot", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("photos");
      open.onerror = () => resolve([]);
      open.onsuccess = () => {
        const db = open.result;
        const keys = db.transaction("photos", "readonly").objectStore("photos").getAllKeys();
        keys.onsuccess = () => {
          db.close();
          resolve(keys.result.map(String));
        };
        keys.onerror = () => {
          db.close();
          resolve([]);
        };
      };
    });
    return { drafts, photos };
  });
}

export function uniqueEmail(prefix = "e2e"): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`;
}
