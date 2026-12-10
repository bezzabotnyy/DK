import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Me, TokenOut } from "../../api/types";
import { draftKey, initialState, saveDraft } from "../bot/botReducer";
import { getPhoto, putPhoto } from "../bot/photoStore";
import { AuthProvider, useAuth } from "./AuthProvider";

const ALICE = "11111111-aaaa-4aaa-8aaa-000000000001";
const BOB = "22222222-bbbb-4bbb-8bbb-000000000002";

function me(id: string): Me {
  return {
    id,
    email: `${id}@test.local`,
    full_name: "Тест",
    phone: null,
    role: "resident",
    contractor: null,
    notify_in_bot: true,
    must_change_password: false,
    pd_consent_at: "2026-11-01T00:00:00Z",
    pd_policy_version: "2026-11",
  };
}

function token(id: string): TokenOut {
  return { access_token: `token-${id}`, token_type: "bearer", expires_in: 900, user: me(id) };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function Probe() {
  const { user, status, logout, login } = useAuth();
  return (
    <div>
      <span data-testid="who">{`${status}:${user?.id ?? "-"}`}</span>
      <button type="button" onClick={() => void logout()}>
        logout
      </button>
      <button type="button" onClick={() => void login("bob@test.local", "secret-pass")}>
        login-bob
      </button>
    </div>
  );
}

function renderAuth() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe("AuthProvider чистит черновики чат-бота", () => {
  beforeEach(() => {
    sessionStorage.clear();
    // Сессия в cookie принадлежит жительнице A
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/refresh")) return json(token(ALICE));
        if (url.includes("/api/auth/logout")) return json({ ok: true });
        if (url.includes("/api/auth/login")) return json(token(BOB));
        return new Response("{}", { status: 404 });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("при выходе удаляет черновик и фото пользователя", async () => {
    saveDraft(ALICE, { ...initialState(true), step: "summary" });
    await putPhoto(ALICE, "p1", new Blob(["a"]));
    renderAuth();
    await waitFor(() => expect(screen.getByTestId("who").textContent).toBe(`auth:${ALICE}`));
    // Свой черновик при входе остаётся
    expect(sessionStorage.getItem(draftKey(ALICE))).not.toBeNull();

    fireEvent.click(screen.getByText("logout"));
    await waitFor(() => expect(screen.getByTestId("who").textContent).toBe("guest:-"));
    expect(sessionStorage.getItem(draftKey(ALICE))).toBeNull();
    expect(await getPhoto(ALICE, "p1")).toBeNull();
  });

  it("при смене пользователя удаляет черновик предыдущего и старый общий ключ", async () => {
    sessionStorage.setItem("dk-bot-draft", JSON.stringify(initialState(true)));
    renderAuth();
    await waitFor(() => expect(screen.getByTestId("who").textContent).toBe(`auth:${ALICE}`));
    expect(sessionStorage.getItem("dk-bot-draft")).toBeNull();

    saveDraft(ALICE, { ...initialState(true), step: "summary" });
    await putPhoto(ALICE, "p1", new Blob(["a"]));
    fireEvent.click(screen.getByText("login-bob"));
    await waitFor(() => expect(screen.getByTestId("who").textContent).toBe(`auth:${BOB}`));
    expect(sessionStorage.getItem(draftKey(ALICE))).toBeNull();
    await waitFor(async () => expect(await getPhoto(ALICE, "p1")).toBeNull());
  });
});
