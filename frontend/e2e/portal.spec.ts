import { expect, test } from "@playwright/test";

import { DEMO, expectNoHorizontalScroll, loginApi, newSession } from "./helpers";

interface MapItem {
  number: string;
}

test.describe("публичная часть", () => {
  test("сценарий 2: на публичной карте только проверенные, отклонённых нет", async ({ page, request }) => {
    const token = await loginApi(request, DEMO.manager);
    const headers = { Authorization: `Bearer ${token}` };
    const all = (await (await request.get("/api/arm/map/requests", { headers })).json()) as {
      items: (MapItem & { verified: boolean })[];
    };
    const unverified = all.items.filter((i) => !i.verified).map((i) => i.number);
    const rejected = (await (
      await request.get("/api/arm/requests", { headers, params: { status: "rejected", page_size: 200 } })
    ).json()) as { items: MapItem[] };

    const publicMap = (await (await request.get("/api/public/map/requests")).json()) as { items: MapItem[] };
    const visible = new Set(publicMap.items.map((i) => i.number));
    expect(publicMap.items.length).toBeGreaterThan(0);
    for (const n of unverified) expect(visible.has(n), `непроверенная ${n} на карте`).toBeFalsy();
    for (const r of rejected.items)
      expect(visible.has(r.number), `отклонённая ${r.number} на карте`).toBeFalsy();

    await page.goto("/");
    await expect(page.getByRole("region", { name: "Карта работ" })).toBeVisible();
    await expect(page.getByText("На карте только заявки, проверенные менеджером")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Работы рядом" })).toBeVisible();
  });

  test("сценарий 3: статус по номеру для гостя без ПД", async ({ page, request }) => {
    const token = await loginApi(request, DEMO.manager);
    const list = (await (
      await request.get("/api/arm/requests", {
        headers: { Authorization: `Bearer ${token}` },
        params: { status: "in_progress" },
      })
    ).json()) as { items: MapItem[] };
    const number = list.items[0]?.number;
    expect(number).toBeTruthy();
    await request.post("/api/auth/logout");

    await page.goto("/status");
    await page.getByLabel("Номер заявки").fill(number!);
    await page.getByRole("button", { name: "Узнать статус" }).click();
    await expect(page.getByText(`Заявка № ${number}`)).toBeVisible();
    await expect(page.getByText("В работе", { exact: true })).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/@|\+7|Иван|Мария|Алексей/);

    const api = await request.get(`/api/public/requests/${number}/status`);
    const body = JSON.stringify(await api.json());
    expect(body).not.toMatch(/author|phone|email|full_name|photo/);
  });

  test("сценарий 4: права — гость и житель не попадают в АРМ, исполнитель не видит реестр", async ({
    browser,
  }) => {
    const guest = await newSession(browser, null);
    await guest.page.goto("/arm/requests");
    await expect(guest.page).toHaveURL(/\/login\?next=/);
    expect((await guest.page.request.get("/api/arm/requests")).status()).toBe(401);
    await guest.context.close();

    const resident = await newSession(browser, DEMO.resident);
    await resident.page.goto("/arm/requests");
    await expect(resident.page).toHaveURL(/\/cabinet$/);
    const forbidden = await resident.page.request.get("/api/arm/requests", {
      headers: { Authorization: `Bearer ${resident.token}` },
    });
    expect(forbidden.status()).toBe(403);
    await resident.context.close();

    const executor = await newSession(browser, DEMO.executorDorservis);
    await executor.page.goto("/arm/requests");
    await expect(executor.page).toHaveURL(/\/executor$/);
    const denied = await executor.page.request.get("/api/arm/requests", {
      headers: { Authorization: `Bearer ${executor.token}` },
    });
    expect(denied.status()).toBe(403);
    await executor.context.close();
  });
});

test.describe("сценарий 5: ширина 360 px без горизонтальной прокрутки", () => {
  const pages = [
    { path: "/", email: null },
    { path: "/report", email: DEMO.resident },
    { path: "/cabinet", email: DEMO.resident },
    { path: "/executor", email: DEMO.executorDorservis },
  ];
  for (const { path, email } of pages) {
    test(`${path}`, async ({ browser }) => {
      const s = await newSession(browser, email, {
        viewport: { width: 360, height: 780 },
        geolocation: { latitude: 57.774, longitude: 40.94 },
        permissions: ["geolocation"],
      });
      await s.page.goto(path);
      await s.page.waitForLoadState("networkidle");
      await expect(s.page.locator("body")).toBeVisible();
      await expectNoHorizontalScroll(s.page);
      await s.context.close();
    });
  }
});

test("сценарий 6: выгрузка реестра в Excel скачивается", async ({ browser }) => {
  const s = await newSession(browser, DEMO.manager, { viewport: { width: 1440, height: 900 } });
  await s.page.goto("/arm/requests");
  await expect(s.page.getByRole("heading", { name: "Заявки" })).toBeVisible();
  const downloadPromise = s.page.waitForEvent("download");
  await s.page.getByRole("button", { name: "Выгрузить в Excel" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^requests-.*\.xlsx$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const file = Buffer.concat(chunks);
  expect(file.subarray(0, 2).toString()).toBe("PK"); // xlsx — это zip
  await s.context.close();
});
