import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Settings } from "../../api/types";
import { ToastProvider } from "../../components/ui/Feedback";
import SettingsPage from "./SettingsPage";

const SETTINGS: Settings = {
  assign_norm_minutes: 30,
  executor_seen_timeout_minutes: 60,
  max_requests_per_day: 5,
  done_visible_days: 7,
  city_bbox: { south: 57.62, west: 40.68, north: 57.92, east: 41.22 },
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("Настройки: форма не теряет правки при перезапросе", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("фоновое обновление данных не затирает введённое значение", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/settings")) return json(SETTINGS);
      if (url.includes("/api/admin/categories")) return json([]);
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </QueryClientProvider>,
    );

    const norm = (await screen.findByLabelText(/Норматив назначения/)) as HTMLInputElement;
    expect(norm).toHaveValue(30);

    fireEvent.change(norm, { target: { value: "99" } });
    expect(norm).toHaveValue(99);

    // Как будто администратор вернулся в окно или соседняя страница сбросила кэш
    const before = fetchMock.mock.calls.length;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
    });
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));

    expect(norm).toHaveValue(99);
  });
});
