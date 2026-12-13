import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "acceptance.spec.ts",
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  use: { baseURL: process.env.E2E_BASE_URL, locale: "ru-RU", timezoneId: "Europe/Moscow" },
});
