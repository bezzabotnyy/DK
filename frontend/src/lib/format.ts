// Даты показываются по Москве: Кострома живёт по МСК.
export const TIME_ZONE = "Europe/Moscow";

interface Parts {
  y: number;
  m: number;
  d: number;
  hh: string;
  mm: string;
}

const partsFormatter = new Intl.DateTimeFormat("ru-RU", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function mskParts(value: Date | string): Parts {
  const date = typeof value === "string" ? new Date(value) : value;
  const map: Record<string, string> = {};
  for (const p of partsFormatter.formatToParts(date)) map[p.type] = p.value;
  return {
    y: Number(map.year),
    m: Number(map.month),
    d: Number(map.day),
    hh: map.hour ?? "00",
    mm: map.minute ?? "00",
  };
}

function dayIndex(p: Parts): number {
  return Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 86_400_000);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Сколько календарных дней (по МСК) между датой и «сейчас»: 0 — сегодня, 1 — вчера. */
export function daysAgo(value: Date | string, now: Date = new Date()): number {
  return dayIndex(mskParts(now)) - dayIndex(mskParts(value));
}

/** «сегодня, 14:58», «вчера, 19:30», иначе «28.11.2026». */
export function formatDateTime(value: Date | string | null | undefined, now: Date = new Date()): string {
  if (!value) return "";
  const p = mskParts(value);
  const ago = daysAgo(value, now);
  if (ago === 0) return `сегодня, ${p.hh}:${p.mm}`;
  if (ago === 1) return `вчера, ${p.hh}:${p.mm}`;
  return `${pad(p.d)}.${pad(p.m)}.${p.y}`;
}

/** «28.11.2026» */
export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const p = mskParts(value);
  return `${pad(p.d)}.${pad(p.m)}.${p.y}`;
}

/** «28.11» */
export function formatDayMonth(value: Date | string | null | undefined): string {
  if (!value) return "";
  const p = mskParts(value);
  return `${pad(p.d)}.${pad(p.m)}`;
}

/** «14:58» */
export function formatTime(value: Date | string | null | undefined): string {
  if (!value) return "";
  const p = mskParts(value);
  return `${p.hh}:${p.mm}`;
}

/** «28.11, 09:12» */
export function formatDayMonthTime(value: Date | string | null | undefined): string {
  if (!value) return "";
  return `${formatDayMonth(value)}, ${formatTime(value)}`;
}

/** «28.11.2026 в 09:12» */
export function formatDateAt(value: Date | string | null | undefined): string {
  if (!value) return "";
  return `${formatDate(value)} в ${formatTime(value)}`;
}

/** «с 10:40» сегодня, иначе «с 28.11» */
export function formatSince(value: Date | string | null | undefined, now: Date = new Date()): string {
  if (!value) return "";
  return daysAgo(value, now) === 0 ? `с ${formatTime(value)}` : `с ${formatDayMonth(value)}`;
}

/** Заголовок группы сообщений чат-бота: «Сегодня», «Вчера», «28.11.2026». */
export function dayGroupLabel(value: Date | string, now: Date = new Date()): string {
  const ago = daysAgo(value, now);
  if (ago === 0) return "Сегодня";
  if (ago === 1) return "Вчера";
  return formatDate(value);
}

/** Длительность для отчётов: «12 мин», «22 ч», «1 д 3 ч». */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return "—";
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} мин`;
  const hours = Math.round(total / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days} д ${rest} ч` : `${days} д`;
}

/** Время ожидания: «12 мин», «1 ч 23 мин». */
export function formatWait(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  if (total < 60) return `${total} мин`;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours < 24) return mins ? `${hours} ч ${mins} мин` : `${hours} ч`;
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${days} д ${h} ч` : `${days} д`;
}

/** «1,8 МБ», «640 КБ» */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} МБ`;
}

/** plural(5, ["заявка", "заявки", "заявок"]) → «заявок» */
export function plural(n: number, forms: [string, string, string]): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

export function initials(name: string): string {
  const parts = name.replace(/[.]/g, " ").split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export const NUMBER_RE = /\b(\d{4}-\d{4,6})\b/;

export function extractNumber(text: string): string | null {
  return NUMBER_RE.exec(text.trim())?.[1] ?? null;
}

/** «2026-...» → дата в формате YYYY-MM-DD по МСК (для фильтров периода). */
export function isoDateMsk(value: Date): string {
  const p = mskParts(value);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}
