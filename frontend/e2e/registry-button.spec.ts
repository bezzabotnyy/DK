import { expect, test } from "@playwright/test";

import { DEMO, loginApi } from "./helpers";

test("АРМ: «Проверить» сохраняет контраст и открывает выбранную заявку", async ({ page }) => {
  await loginApi(page.request, DEMO.manager);
  await page.goto("/arm/requests");
  const action = page.getByRole("link", { name: "Проверить", exact: true }).first();
  await expect(action).toBeVisible();
  const href = await action.getAttribute("href");
  const white = "rgb(255, 255, 255)";
  await expect(action).toHaveCSS("color", white);

  await action.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await expect(action).toHaveCSS("outline-style", "solid");
  await action.hover();
  // Дождаться окончания перехода, иначе можно прочитать исходный цвет.
  await action.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
  await expect(action).toHaveCSS("color", white);
  await page.mouse.down();
  await expect(action).toHaveCSS("color", white);
  await page.mouse.up();
  await expect(page).toHaveURL(href!);
  await expect(page.getByRole("button", { name: "Подтвердить и показать на карте" })).toBeVisible();
});
