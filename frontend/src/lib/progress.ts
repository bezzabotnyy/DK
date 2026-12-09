import { formatDayMonthTime } from "./format";
import type { StatusCode } from "./status";

/** Поля заявки, из которых строится «Ход работ». */
export interface ProgressSource {
  status: StatusCode;
  created_at: string;
  verified_at?: string | null;
  first_assigned_at?: string | null;
  assigned_at?: string | null;
  started_at?: string | null;
  done_at?: string | null;
  rejected_at?: string | null;
  reject_reason_label?: string | null;
  reject_comment?: string | null;
  contractor_name?: string | null;
  category?: { name: string } | null;
}

export type StepState = "done" | "current" | "pending" | "rejected";

export interface ProgressStep {
  key: "sent" | "verified" | "assigned" | "in_progress" | "done" | "rejected";
  title: string;
  time: string | null;
  note: string | null;
  state: StepState;
}

const ORDER: Record<StatusCode, number> = {
  NEW: 1,
  ASSIGNED: 3,
  IN_PROGRESS: 4,
  DONE: 5,
  REJECTED: 1,
};

/**
 * «Ход работ»: отправлена → проверена менеджером → назначен исполнитель → в работе → выполнена.
 * Пройденные шаги — с временем и пояснением, текущий выделен, будущие серые.
 * У отклонённой заявки после пройденных шагов идёт шаг «Отклонена» с причиной.
 */
export function buildProgress(r: ProgressSource, opts: { compact?: boolean } = {}): ProgressStep[] {
  const reached = r.status === "NEW" && r.verified_at ? 2 : ORDER[r.status];
  const time = (v?: string | null) => (v ? formatDayMonthTime(v) : null);
  const assignedAt = r.assigned_at ?? r.first_assigned_at;
  const all: Omit<ProgressStep, "state">[] = [
    {
      key: "sent",
      title: "Заявка отправлена",
      time: time(r.created_at),
      note:
        opts.compact || !r.category
          ? "фото и место приложены"
          : `категория «${r.category.name}», фото и место приложены`,
    },
    {
      key: "verified",
      title: "Проверена менеджером",
      time: time(r.verified_at),
      note: "появилась на карте работ",
    },
    {
      key: "assigned",
      title: "Назначен исполнитель",
      time: time(assignedAt),
      note: r.contractor_name ?? null,
    },
    { key: "in_progress", title: "В работе", time: time(r.started_at), note: "бригада выехала на место" },
    { key: "done", title: "Выполнена", time: time(r.done_at), note: "фото «После» приложено" },
  ];

  if (r.status === "REJECTED") {
    const passed = all.slice(0, r.verified_at ? 2 : 1).map((s) => ({ ...s, state: "done" as const }));
    const reason = [r.reject_reason_label, r.reject_comment].filter(Boolean).join(". ");
    return [
      ...passed,
      {
        key: "rejected",
        title: "Отклонена",
        time: time(r.rejected_at),
        note: reason ? `причина: ${reason}` : null,
        state: "rejected",
      },
    ];
  }

  return all.map((step, index) => {
    const position = index + 1;
    if (position < reached) return { ...step, state: "done" };
    if (position === reached) return { ...step, state: r.status === "DONE" ? "done" : "current" };
    const futureNote: Record<string, string | null> = {
      verified: "менеджер проверит фото и место",
      assigned: "по закреплению улиц",
      in_progress: null,
      done: "исполнитель приложит фото «После»",
    };
    return { ...step, time: null, note: futureNote[step.key] ?? null, state: "pending" };
  });
}
