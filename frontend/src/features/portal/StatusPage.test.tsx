import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import StatusPage from "./StatusPage";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function Harness() {
  const navigate = useNavigate();
  return (
    <div>
      <button type="button" onClick={() => navigate("/status?number=2026-0147")}>
        открыть по ссылке
      </button>
      <StatusPage />
    </div>
  );
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/status"]}>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Статус по номеру: поле следует за адресом", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("переход по ссылке с номером подставляет его в поле ввода", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/status")) {
          return json({
            number: "2026-0147",
            category: "Ямы",
            status: "ASSIGNED",
            verified: true,
            status_label: "Назначена",
            status_since: "2026-12-12T10:00:00Z",
            created_at: "2026-12-11T09:00:00Z",
          });
        }
        return json({});
      }),
    );

    renderPage();
    const input = screen.getByPlaceholderText("2026-0147") as HTMLInputElement;
    expect(input).toHaveValue("");

    fireEvent.click(screen.getByText("открыть по ссылке"));

    // Раньше поле оставалось пустым, хотя ниже уже показывался статус заявки
    expect(input).toHaveValue("2026-0147");
    expect(await screen.findByText(/Заявка № 2026-0147/)).toBeInTheDocument();
  });
});
