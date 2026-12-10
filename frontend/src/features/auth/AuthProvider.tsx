import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { api, onSessionChange, refreshSession, setAccessToken } from "../../api/client";
import type { Me, TokenOut } from "../../api/types";
import { purgeBotData } from "../bot/cleanup";

type Status = "loading" | "guest" | "auth";

interface AuthContextValue {
  user: Me | null;
  status: Status;
  login: (email: string, password: string) => Promise<Me>;
  register: (data: {
    email: string;
    password: string;
    full_name: string;
    phone?: string | null;
  }) => Promise<Me>;
  logout: () => Promise<void>;
  setUser: (user: Me) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<Me | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const queryClient = useQueryClient();

  const apply = useCallback((token: TokenOut | null) => {
    if (token) {
      // Сменился пользователь (или вошли после чужой сессии) — черновики бота других жителей удаляем.
      // Синхронная часть (sessionStorage) выполняется до перерисовки, фото в IndexedDB — следом.
      void purgeBotData(token.user.id);
      setAccessToken(token.access_token);
      setUserState(token.user);
      setStatus("auth");
    } else {
      setAccessToken(null);
      setUserState(null);
      setStatus("guest");
    }
  }, []);

  useEffect(() => {
    const off = onSessionChange(apply);
    void refreshSession().then((token) => {
      if (!token) apply(null);
    });
    // Токен живёт 15 минут — обновляем заранее
    const id = window.setInterval(() => void refreshSession(), 12 * 60_000);
    return () => {
      off();
      window.clearInterval(id);
    };
  }, [apply]);

  const login = useCallback(
    async (email: string, password: string) => {
      const token = await api<TokenOut>("/auth/login", { body: { email, password } });
      queryClient.clear();
      apply(token);
      return token.user;
    },
    [apply, queryClient],
  );

  const register = useCallback(
    async (data: { email: string; password: string; full_name: string; phone?: string | null }) => {
      const token = await api<TokenOut>("/auth/register", { body: { ...data, pd_consent: true } });
      queryClient.clear();
      apply(token);
      return token.user;
    },
    [apply, queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      // Черновик заявки и фото не должны достаться следующему пользователю этой вкладки
      await purgeBotData(null);
      queryClient.clear();
      apply(null);
    }
  }, [apply, queryClient]);

  const setUser = useCallback((next: Me) => setUserState(next), []);

  const value = useMemo(
    () => ({ user, status, login, register, logout, setUser }),
    [user, status, login, register, logout, setUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth вне AuthProvider");
  return ctx;
}

/** Куда отправить пользователя после входа по его роли. */
export function homeFor(user: Me): string {
  if (user.must_change_password) return "/change-password";
  switch (user.role) {
    case "manager":
    case "admin":
      return "/arm/requests";
    case "executor":
      return "/executor";
    default:
      return "/cabinet";
  }
}
