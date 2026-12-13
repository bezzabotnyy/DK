import type { TokenOut } from "./types";

/** Ошибка API: текст для человека в detail, машинный код в code. */
export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

type Listener = (token: TokenOut | null) => void;

let accessToken: string | null = null;
let refreshing: Promise<TokenOut | null> | null = null;
const listeners = new Set<Listener>();

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function onSessionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(token: TokenOut | null): void {
  for (const l of listeners) l(token);
}

async function parseError(response: Response): Promise<ApiRequestError> {
  let code = "error";
  let detail = response.status >= 500 ? "Сервис временно недоступен. Попробуйте позже" : "Ошибка запроса";
  try {
    const body = (await response.json()) as { detail?: unknown; code?: string };
    if (typeof body.detail === "string") detail = body.detail;
    if (body.code) code = body.code;
  } catch {
    // ответ без JSON — оставляем текст по умолчанию
  }
  return new ApiRequestError(response.status, code, detail);
}

/** Обновить access-токен по httpOnly-cookie. Параллельные вызовы ждут один запрос. */
export async function refreshSession(): Promise<TokenOut | null> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const response = await fetch("/api/auth/refresh", { method: "POST", credentials: "include" });
        if (!response.ok) {
          accessToken = null;
          emit(null);
          return null;
        }
        const data = (await response.json()) as TokenOut;
        accessToken = data.access_token;
        emit(data);
        return data;
      } catch {
        return null;
      } finally {
        setTimeout(() => {
          refreshing = null;
        }, 0);
      }
    })();
  }
  return refreshing;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  query?: Record<string, string | number | boolean | null | undefined>;
  signal?: AbortSignal;
  retry?: boolean;
}

export function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = new URL(path.startsWith("/api") ? path : `/api${path}`, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  return url.pathname + url.search;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await raw(path, options);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function raw(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const url = buildUrl(path, options.query);
  const response = await fetch(url, {
    method: options.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    signal: options.signal,
    credentials: "include",
  });
  if (response.status === 401 && options.retry !== false && !url.startsWith("/api/auth/")) {
    const refreshed = await refreshSession();
    if (refreshed) return raw(path, { ...options, retry: false });
  }
  if (!response.ok) throw await parseError(response);
  return response;
}

/** Скачать файл (выгрузки Excel/PDF) с авторизацией. */
export async function download(
  path: string,
  query: RequestOptions["query"],
  fallbackName: string,
): Promise<void> {
  const response = await raw(path, { query });
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Живые blob: URL фотографий: путь → адрес. Нужны, чтобы освобождать память. */
const imageUrls = new Map<string, string>();

/** Фото отдаются только с авторизацией, поэтому <img src> получает blob: URL. */
export async function fetchImageUrl(path: string): Promise<string> {
  const response = await raw(path);
  const url = URL.createObjectURL(await response.blob());
  // Повторная загрузка того же фото не должна оставлять предыдущий blob в памяти
  releaseImageUrl(path);
  imageUrls.set(path, url);
  return url;
}

/** Освободить blob: URL фото — вызывается, когда запись уходит из кэша запросов. */
export function releaseImageUrl(path: string): void {
  const url = imageUrls.get(path);
  if (!url) return;
  URL.revokeObjectURL(url);
  imageUrls.delete(path);
}
