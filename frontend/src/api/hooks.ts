import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";

import { api, fetchImageUrl, releaseImageUrl } from "./client";
import type {
  AdminUsers,
  ArmDetail,
  ArmList,
  ArmMap,
  Category,
  Contractors,
  ExecutorItem,
  ExecutorList,
  MyRequestDetail,
  MyRequests,
  NearbyOut,
  Notifications,
  PublicMapOut,
  PublicStatus,
  Report,
  Settings,
  StreetAssignments,
  Streets,
  Vehicles,
} from "./types";

/** Заявка из бота появляется в АРМ меньше чем за минуту: опрос раз в 10 секунд. */
export const POLL_MS = 10_000;

export type Query = Record<string, string | number | boolean | null | undefined>;

export const keys = {
  categories: ["categories"] as const,
  publicMap: (q: Query) => ["public-map", q] as const,
  nearby: (q: Query) => ["nearby", q] as const,
  vehicles: ["vehicles"] as const,
  status: (n: string) => ["status", n] as const,
  my: (q: Query) => ["my", q] as const,
  myOne: (n: string) => ["my", "one", n] as const,
  notifications: ["notifications"] as const,
  arm: (q: Query) => ["arm", "list", q] as const,
  armOne: (n: string) => ["arm", "one", n] as const,
  armMap: (q: Query) => ["arm", "map", q] as const,
  armBadge: ["arm", "badge"] as const,
  contractors: ["contractors"] as const,
  streets: ["streets"] as const,
  assignments: ["street-assignments"] as const,
  executor: (tab: string) => ["executor", "list", tab] as const,
  executorOne: (n: string) => ["executor", "one", n] as const,
  report: (q: Query) => ["report", q] as const,
  users: (q: Query) => ["admin", "users", q] as const,
  adminCategories: ["admin", "categories"] as const,
  settings: ["admin", "settings"] as const,
};

export const useCategories = () =>
  useQuery({
    queryKey: keys.categories,
    queryFn: () => api<Category[]>("/public/categories"),
    staleTime: 300_000,
  });

export const usePublicMap = (q: Query) =>
  useQuery({
    queryKey: keys.publicMap(q),
    queryFn: () => api<PublicMapOut>("/public/map/requests", { query: q }),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });

export const useNearby = (q: Query, enabled = true) =>
  useQuery({
    queryKey: keys.nearby(q),
    queryFn: () => api<NearbyOut>("/public/requests/nearby", { query: q }),
    enabled,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });

export const usePublicStatus = (number: string | null) =>
  useQuery({
    queryKey: keys.status(number ?? ""),
    queryFn: () => api<PublicStatus>(`/public/requests/${encodeURIComponent(number ?? "")}/status`),
    enabled: Boolean(number),
    retry: false,
  });

export const useMyRequests = (q: Query, enabled = true) =>
  useQuery({
    queryKey: keys.my(q),
    queryFn: () => api<MyRequests>("/requests/my", { query: q }),
    enabled,
    refetchInterval: POLL_MS * 3,
    placeholderData: keepPreviousData,
  });

export const useMyRequest = (number: string | undefined) =>
  useQuery({
    queryKey: keys.myOne(number ?? ""),
    queryFn: () => api<MyRequestDetail>(`/requests/my/${number}`),
    enabled: Boolean(number),
    refetchInterval: POLL_MS * 3,
  });

export const useNotifications = (enabled: boolean) =>
  useQuery({
    queryKey: keys.notifications,
    queryFn: () => api<Notifications>("/notifications", { query: { limit: 200 } }),
    enabled,
    refetchInterval: POLL_MS,
  });

export const useArmRequests = (q: Query) =>
  useQuery({
    queryKey: keys.arm(q),
    queryFn: () => api<ArmList>("/arm/requests", { query: q }),
    refetchInterval: POLL_MS,
    placeholderData: keepPreviousData,
  });

export const useArmRequest = (number: string | undefined) =>
  useQuery({
    queryKey: keys.armOne(number ?? ""),
    queryFn: () => api<ArmDetail>(`/arm/requests/${number}`),
    enabled: Boolean(number),
    refetchInterval: POLL_MS * 3,
  });

export const useArmMap = (q: Query) =>
  useQuery({
    queryKey: keys.armMap(q),
    queryFn: () => api<ArmMap>("/arm/map/requests", { query: q }),
    refetchInterval: POLL_MS * 3,
    placeholderData: keepPreviousData,
  });

/**
 * Уборочная техника для АРМ. Позиции обновляются раз в 5 секунд, пока слой показан
 * (устав: не реже раза в 30 секунд). Если техника выключена на сервере, опрос останавливается.
 */
export const useArmVehicles = (enabled: boolean) =>
  useQuery({
    queryKey: keys.vehicles,
    queryFn: () => api<Vehicles>("/arm/vehicles"),
    refetchInterval: (query) => (query.state.data?.enabled === false ? false : 5_000),
    enabled,
    staleTime: 3_000,
    retry: 1,
  });

export const useArmBadge = (enabled: boolean) =>
  useQuery({
    queryKey: keys.armBadge,
    queryFn: () => api<{ unverified: number }>("/arm/badge"),
    enabled,
    refetchInterval: POLL_MS,
  });

export const useContractors = (enabled = true) =>
  useQuery({ queryKey: keys.contractors, queryFn: () => api<Contractors>("/arm/contractors"), enabled });

export const useStreets = () =>
  useQuery({ queryKey: keys.streets, queryFn: () => api<Streets>("/arm/streets") });

export const useStreetAssignments = () =>
  useQuery({ queryKey: keys.assignments, queryFn: () => api<StreetAssignments>("/arm/street-assignments") });

export const useExecutorRequests = (tab: string) =>
  useQuery({
    queryKey: keys.executor(tab),
    queryFn: () => api<ExecutorList>("/executor/requests", { query: { tab } }),
    refetchInterval: POLL_MS * 2,
    placeholderData: keepPreviousData,
  });

export const useExecutorRequest = (number: string | undefined) =>
  useQuery({
    queryKey: keys.executorOne(number ?? ""),
    refetchOnMount: "always",
    queryFn: () => api<ExecutorItem>(`/executor/requests/${number}`),
    enabled: Boolean(number),
  });

export const useReport = (q: Query) =>
  useQuery({
    queryKey: keys.report(q),
    queryFn: () => api<Report>("/reports/summary", { query: q }),
    placeholderData: keepPreviousData,
  });

export const useAdminUsers = (q: Query) =>
  useQuery({
    queryKey: keys.users(q),
    queryFn: () => api<AdminUsers>("/admin/users", { query: q }),
    placeholderData: keepPreviousData,
  });

export const useAdminCategories = () =>
  useQuery({ queryKey: keys.adminCategories, queryFn: () => api<Category[]>("/admin/categories") });

export const useSettings = () =>
  useQuery({
    queryKey: keys.settings,
    queryFn: () => api<Settings>("/admin/settings"),
    // Форма настроек редактируется на месте: фоновое обновление не должно затирать правки
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });

/** blob: URL для фото (фото отдаются только с токеном). */
export const useAuthImage = (path: string | null | undefined) =>
  useQuery({
    queryKey: ["image", path],
    queryFn: () => fetchImageUrl(path ?? ""),
    enabled: Boolean(path),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });

/**
 * Фото живут в blob: URL, а react-query сам их не освобождает. Подписываемся на удаление
 * записей кэша и отзываем адрес: иначе память под фото растёт всю смену.
 */
export function attachImageCleanup(queryClient: QueryClient): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "removed") return;
    const [scope, path] = event.query.queryKey as unknown[];
    if (scope === "image" && typeof path === "string") releaseImageUrl(path);
  });
}
