import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "manual.spec.ts",
  workers: 1,
  timeout: 60000,
  use: { baseURL: process.env.E2E_BASE_URL, locale: "ru-RU" },
  projects: ["chromium", "firefox"].map(browserName => ({ name: browserName, use: { browserName: browserName as "chromium" | "firefox" } })),
});
