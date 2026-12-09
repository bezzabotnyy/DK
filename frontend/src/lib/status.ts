// Единственное место, где статусы получают подписи и цвета. Значения — из design/tokens.json.
import tokens from "../../../design/tokens.json";

export type StatusCode = keyof typeof tokens.status;

export const STATUS_CODES = Object.keys(tokens.status) as StatusCode[];

export interface StatusStyle {
  label: string;
  bg: string;
  fg: string;
  marker: string | null;
}

/** «Принята» — проверенная новая заявка: на макете её нет, цвета из design/README.md. */
const ACCEPTED: StatusStyle = {
  label: "Принята",
  bg: tokens.status.NEW.bg,
  fg: tokens.status.NEW.fg,
  marker: tokens.status.NEW.marker,
};

/** Непроверенные заявки на карте АРМ — отдельный цвет. */
export const UNVERIFIED_MARKER = tokens.color["muted-2"];
export const VEHICLE_MARKER = tokens.vehicle.marker;

export function statusStyle(status: StatusCode, verified = false): StatusStyle {
  if (status === "NEW" && verified) return ACCEPTED;
  const s = tokens.status[status];
  return { label: s.label, bg: s.bg, fg: s.fg, marker: s.marker };
}

/** Подпись статуса. В АРМ «Новая» остаётся «Новая» — проверка видна в колонке «На карте». */
export function statusLabel(
  status: StatusCode,
  verified = false,
  context: "public" | "arm" = "public",
): string {
  if (context === "arm") return tokens.status[status].label;
  return statusStyle(status, verified).label;
}

export function markerColor(status: StatusCode, verified: boolean): string | null {
  if (status === "NEW" && !verified) return UNVERIFIED_MARKER;
  return statusStyle(status, verified).marker;
}

export interface LegendItem {
  key: string;
  label: string;
  color: string;
  shape: "dot" | "square";
  disabled?: boolean;
}

export const PUBLIC_LEGEND: LegendItem[] = [
  { key: "accepted", label: "Принята", color: ACCEPTED.marker ?? "", shape: "dot" },
  {
    key: "assigned",
    label: tokens.status.ASSIGNED.label,
    color: tokens.status.ASSIGNED.marker,
    shape: "dot",
  },
  {
    key: "progress",
    label: tokens.status.IN_PROGRESS.label,
    color: tokens.status.IN_PROGRESS.marker,
    shape: "dot",
  },
  { key: "done", label: "Выполнена за неделю", color: tokens.status.DONE.marker, shape: "dot" },
];

export const VEHICLE_LEGEND: LegendItem = {
  key: "vehicle",
  label: "Техника",
  color: VEHICLE_MARKER,
  shape: "square",
};

export const ARM_LEGEND: LegendItem[] = [
  { key: "unverified", label: "Ждёт проверки", color: UNVERIFIED_MARKER, shape: "dot" },
  ...PUBLIC_LEGEND.slice(0, 3),
  { key: "done", label: tokens.status.DONE.label, color: tokens.status.DONE.marker, shape: "dot" },
];

export const REJECT_REASONS: { value: string; label: string }[] = [
  { value: "duplicate", label: "Повтор другой заявки" },
  { value: "fake", label: "Ложная или шуточная заявка" },
  { value: "out_of_city", label: "Не в границах города" },
  { value: "not_road", label: "Не относится к дорогам" },
  { value: "other", label: "Другое" },
];

export const ROLE_LABELS: Record<string, string> = {
  resident: "Житель",
  executor: "Исполнитель",
  manager: "Менеджер",
  admin: "Администратор",
};

export const COLORS = tokens.color;
