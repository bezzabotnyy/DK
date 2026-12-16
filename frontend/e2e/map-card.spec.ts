import { expect, test, type Locator } from "@playwright/test";

import { DEMO, loginApi } from "./helpers";

// Проверяем каждую строку, включая переносы и перекрытие соседними панелями.
async function expectReadable(text: Locator) {
  await expect(text).toBeVisible();
  await expect
    .poll(() =>
      text.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return Array.from(range.getClientRects()).every((rect) =>
          [rect.left + 1, rect.right - 1].every((x) =>
            element.contains(document.elementFromPoint(x, rect.top + rect.height / 2)),
          ),
        );
      }),
    )
    .toBe(true);
}

for (const [width, height] of [
  [1920, 1080],
  [1366, 768],
  [390, 844],
] as const) {
  test(`карта: карточка заявки при ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const desktop = width >= 1024;
    if (desktop) await loginApi(page.request, DEMO.resident);
    const title = "Повреждение покрытия у нерегулируемого пешеходного перехода";
    const contractor = "ООО «Дорожно-эксплуатационное управление городских магистралей»";
    await page.route("**/api/public/map/requests*", async (route) => {
      const response = await route.fetch();
      const { items } = await response.json();
      // На телефоне точка попала бы под раскрывшуюся нижнюю панель.
      const item = {
        ...items[0],
        lat: desktop ? 57.7677 : 57.759,
        lon: 40.9214,
        title,
        contractor_name: contractor,
      };
      await route.fulfill({ json: { items: [item], total: 1 } });
    });

    await page.goto(desktop ? "/report" : "/");
    const marker = page.locator(".dk-marker");
    await marker.click();
    const heading = page.getByText(title, { exact: true });
    const details = page.getByText(contractor);
    await expectReadable(heading);
    await expectReadable(details);
    if (desktop) {
      const left = await heading.evaluate((el) => el.getBoundingClientRect().left);
      await page.getByRole("button", { name: "Приблизить" }).click();
      await expect.poll(() => heading.evaluate((el) => el.getBoundingClientRect().left)).toBeLessThan(left);
      await expectReadable(details);
      await page.getByRole("button", { name: "Отдалить" }).click();
      await expect.poll(() => heading.evaluate((el) => el.getBoundingClientRect().left)).toBeCloseTo(left, 0);
      await expectReadable(heading);
    } else {
      await marker.click({ trial: true });
    }
    await page.getByRole("button", { name: "Закрыть карточку заявки" }).click();
    await expect(heading).toBeHidden();
  });
}
