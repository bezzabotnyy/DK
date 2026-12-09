import { useMemo, useState } from "react";

import { download } from "../../api/client";
import { useCategories, useContractors, useReport } from "../../api/hooks";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { ErrorState, Skeleton, useToast } from "../../components/ui/Feedback";
import { Field, Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { isoDateMsk, mskParts, plural } from "../../lib/format";
import { cn, useDocumentTitle } from "../../lib/hooks";

type Preset = "today" | "7d" | "30d" | "this_month" | "prev_month" | "custom";

const MONTHS = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

/** Границы периода (даты по Москве, включительно). */
export function periodRange(preset: Preset, now: Date = new Date()): { from: string; to: string } {
  const today = isoDateMsk(now);
  const shift = (days: number) => isoDateMsk(new Date(now.getTime() - days * 86_400_000));
  const p = mskParts(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: shift(6), to: today };
    case "this_month":
      return { from: `${p.y}-${pad(p.m)}-01`, to: today };
    case "prev_month": {
      const y = p.m === 1 ? p.y - 1 : p.y;
      const m = p.m === 1 ? 12 : p.m - 1;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
    }
    default:
      return { from: shift(29), to: today };
  }
}

function Stat({
  title,
  value,
  extra,
  note,
  noteTone = "muted",
}: {
  title: string;
  value: string;
  extra?: React.ReactNode;
  note: React.ReactNode;
  noteTone?: "muted" | "good" | "bad";
}) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="text-[13px] text-muted">{title}</span>
      <span className="flex items-baseline gap-2">
        <span className="text-[30px] font-bold leading-tight text-ink">{value}</span>
        {extra}
      </span>
      <span
        className={cn(
          "text-[13px]",
          noteTone === "good"
            ? "font-semibold text-success"
            : noteTone === "bad"
              ? "font-semibold text-danger"
              : "text-muted",
        )}
      >
        {note}
      </span>
    </Card>
  );
}

export default function ReportsPage() {
  useDocumentTitle("Отчёты");
  const toast = useToast();
  const now = new Date();
  const p = mskParts(now);
  const prevMonth = `${MONTHS[(p.m + 10) % 12]} ${p.m === 1 ? p.y - 1 : p.y}`;
  const [preset, setPreset] = useState<Preset>("this_month");
  const [custom, setCustom] = useState(() => periodRange("30d"));
  const [categoryId, setCategoryId] = useState("");
  const [contractorId, setContractorId] = useState("");
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);
  const { data: categories } = useCategories();
  const { data: contractors } = useContractors();

  const range = preset === "custom" ? custom : periodRange(preset, now);
  const query = useMemo(
    () => ({
      from: range.from,
      to: range.to,
      category_id: categoryId || undefined,
      contractor_id: contractorId || undefined,
    }),
    [range.from, range.to, categoryId, contractorId],
  );
  const { data: report, error, isLoading, refetch } = useReport(query);

  const exportFile = async (kind: "xlsx" | "pdf") => {
    setBusy(kind);
    try {
      await download(`/reports/export.${kind}`, query, `report.${kind}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const s = report?.summary;
  const maxCat = Math.max(1, ...(report?.by_category.map((c) => c.count) ?? [1]));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold text-ink">Отчёт по заявкам</h1>
          {report && (
            <p className="text-[14px] text-muted">
              {report.date_from.split("-").reverse().join(".")} —{" "}
              {report.date_to.split("-").reverse().join(".")}
              {report.category_name ? ` · ${report.category_name}` : ""}
              {report.contractor_name ? ` · ${report.contractor_name}` : ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Период" className="w-[200px]">
            <Select value={preset} onChange={(e) => setPreset(e.target.value as Preset)} className="py-2">
              <option value="today">Сегодня</option>
              <option value="7d">Последние 7 дней</option>
              <option value="30d">Последние 30 дней</option>
              <option value="this_month">
                {MONTHS[p.m - 1]} {p.y}
              </option>
              <option value="prev_month">{prevMonth}</option>
              <option value="custom">Свой интервал</option>
            </Select>
          </Field>
          {preset === "custom" && (
            <>
              <Field label="С" className="w-[150px]">
                <Input
                  type="date"
                  value={custom.from}
                  onChange={(e) => setCustom({ ...custom, from: e.target.value })}
                  className="bg-surface py-2"
                />
              </Field>
              <Field label="По" className="w-[150px]">
                <Input
                  type="date"
                  value={custom.to}
                  onChange={(e) => setCustom({ ...custom, to: e.target.value })}
                  className="bg-surface py-2"
                />
              </Field>
            </>
          )}
          <Field label="Категория" className="w-[180px]">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="py-2">
              <option value="">Все</option>
              {(categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Исполнитель" className="w-[200px]">
            <Select value={contractorId} onChange={(e) => setContractorId(e.target.value)} className="py-2">
              <option value="">Все</option>
              {(contractors?.items ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="secondary" onClick={() => void exportFile("xlsx")} loading={busy === "xlsx"}>
            Excel
          </Button>
          <Button variant="secondary" onClick={() => void exportFile("pdf")} loading={busy === "pdf"}>
            PDF
          </Button>
        </div>
      </div>

      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {isLoading && (
        <div className="grid gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      )}
      {s && report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              title="Всего заявок"
              value={String(s.total)}
              note={`${s.rejected} отклонено при проверке`}
            />
            <Stat
              title="Выполнено"
              value={String(s.done)}
              extra={
                s.done_share !== null && (
                  <span className="text-[16px] font-semibold text-success">
                    {Math.round(s.done_share * 100)}%
                  </span>
                )
              }
              note={`${s.in_work} ещё в работе`}
            />
            <Stat
              title="Среднее время назначения"
              value={s.avg_assign_label}
              note={
                s.assign_within_norm === null
                  ? "нет назначенных заявок"
                  : s.assign_within_norm
                    ? `в нормативе ${s.assign_norm_minutes} мин`
                    : `выше норматива ${s.assign_norm_minutes} мин`
              }
              noteTone={s.assign_within_norm === null ? "muted" : s.assign_within_norm ? "good" : "bad"}
            />
            <Stat
              title="Среднее время исполнения"
              value={s.avg_exec_label}
              note={`${s.overdue} ${plural(s.overdue, ["заявка", "заявки", "заявок"])} просрочено`}
              noteTone={s.overdue ? "bad" : "good"}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
            <div className="flex flex-col gap-4">
              <Card className="p-5">
                <h2 className="mb-3 text-[18px] font-semibold text-ink">Заявки по категориям</h2>
                <ul className="flex flex-col gap-3">
                  {report.by_category.map((c) => (
                    <li key={c.category_id}>
                      <div className="flex justify-between text-[15px]">
                        <span className="text-ink">{c.name}</span>
                        <b className="text-ink">{c.count}</b>
                      </div>
                      <div className="mt-1 h-2 rounded-chip bg-bg-2" aria-hidden>
                        <div
                          className="h-2 rounded-chip bg-primary"
                          style={{ width: `${(c.count / maxCat) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card className="p-5">
                <h2 className="mb-3 text-[18px] font-semibold text-ink">Отклонённые по причинам</h2>
                <ul className="flex flex-col gap-1.5 text-[15px]">
                  {report.rejected_by_reason.map((r) => (
                    <li key={r.reason} className="flex justify-between">
                      <span className="text-ink-2">{r.label}</span>
                      <b className="text-ink">{r.count}</b>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
            <Card className="self-start overflow-x-auto">
              <h2 className="px-5 pb-2 pt-5 text-[18px] font-semibold text-ink">Исполнители</h2>
              <table className="w-full min-w-[520px] text-[15px]">
                <thead>
                  <tr className="border-b border-border text-[12px] font-semibold text-muted">
                    <th className="px-5 py-2.5 text-left">Исполнитель</th>
                    <th className="px-3 py-2.5 text-right">Заявок</th>
                    <th className="px-3 py-2.5 text-right">Выполнено</th>
                    <th className="px-3 py-2.5 text-right">Ср. время</th>
                    <th className="px-5 py-2.5 text-right">Просрочено</th>
                  </tr>
                </thead>
                <tbody>
                  {report.by_contractor.map((c) => (
                    <tr key={c.contractor_id} className="border-b border-border last:border-0">
                      <td className="px-5 py-3 font-semibold text-ink">{c.name}</td>
                      <td className="px-3 py-3 text-right">{c.total}</td>
                      <td className="px-3 py-3 text-right">{c.done}</td>
                      <td className="px-3 py-3 text-right">{c.avg_exec_label}</td>
                      <td
                        className={cn("px-5 py-3 text-right", c.overdue > 2 && "font-semibold text-danger")}
                      >
                        {c.overdue}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
