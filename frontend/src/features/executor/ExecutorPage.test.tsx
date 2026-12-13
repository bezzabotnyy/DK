import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExecutorItem } from "../../api/types";
import { ToastProvider } from "../../components/ui/Feedback";
import { AuthProvider } from "../auth/AuthProvider";
import ExecutorPage from "./ExecutorPage";

/** Заявка назначена, но исполнитель её ещё не открывал. */
function item(number: string): ExecutorItem {
  return {
    number,
    title: "Снежный занос",
    category: { id: "c1", code: "WINTER", name: "Зимняя уборка", short_name: "Снег" },
    status: "ASSIGNED",
    address: "ул. Советская, 1",
    address_note: null,
    comment: null,
    lat: 57.7677,
    lon: 40.9264,
    created_at: "2026-12-12T09:00:00Z",
    assigned_at: "2026-12-12T10:00:00Z",
    executor_seen_at: null,
    started_at: null,
    done_at: null,
    photos_before: [],
    photos_after: [],
  };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/executor"]}>
        <ToastProvider>
          <AuthProvider>
            <ExecutorPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("АРМ исполнителя: список не открывает заявки", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("показ списка не отправляет запрос карточки и не отмечает заявки открытыми", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/auth/refresh")) return new Response("{}", { status: 401 });
      if (url.includes("/api/executor/requests?")) {
        return json({
          items: [item("2026-0001"), item("2026-0002")],
          total: 2,
          counts: { assigned: 2, in_progress: 0, done: 0 },
          contractor: { id: "c1", name: "МУП «Дорсервис»" },
        });
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    await waitFor(() => expect(screen.getByTestId("executor-card-2026-0001")).toBeInTheDocument());
    expect(screen.getByTestId("executor-card-2026-0002")).toBeInTheDocument();

    // GET /executor/requests/{number} на сервере ставит executor_seen_at,
    // поэтому из списка его отправлять нельзя — иначе «не открыта» пропадает у всех сразу.
    const detailCalls = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((url) => /\/api\/executor\/requests\/[^?]+/.test(url));
    expect(detailCalls).toEqual([]);
  });
});
