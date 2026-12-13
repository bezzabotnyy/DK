import { EyeOff } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";

import { download } from "../../api/client";
import { useArmRequests } from "../../api/hooks";
import type { ArmListItem } from "../../api/types";
import { Button, ButtonLink } from "../../components/ui/Button";
import { EmptyState, ErrorState, SkeletonList, useToast } from "../../components/ui/Feedback";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { Tabs } from "../../components/ui/Tabs";
import { formatDateTime } from "../../lib/format";
import { cn, useDocumentTitle, useNow } from "../../lib/hooks";
import type { StatusCode } from "../../lib/status";
import { FiltersBar, useArmFilters } from "./filters";

function OnMap({ item }: { item: ArmListItem }) {
  if (item.status === "REJECTED") return <span className="text-muted">Не публикуется</span>;
  if (!item.verified) return <span className="font-semibold text-primary-strong">Ждёт проверки</span>;
  return <span className="text-muted">Проверена</span>;
}

function ContractorCell({ item }: { item: ArmListItem }) {
  if (item.contractor) {
    return (
      <span className="flex flex-col">
        <span>{item.contractor.name}</span>
        {item.unseen_by_executor && (
          <span className="mt-0.5 inline-flex items-center gap-1 text-[12px] font-semibold text-danger">
            <EyeOff className="h-3.5 w-3.5" aria-hidden /> не открыта исполнителем
          </span>
        )}
      </span>
    );
  }
  if (item.suggested_contractor && item.status === "NEW") {
    return <span className="text-ink-2">предложен: {item.suggested_contractor.name}</span>;
  }
  return <span className="text-muted">—</span>;
}

export default function RegistryPage() {
  useDocumentTitle("Заявки");
  const navigate = useNavigate();
  const location = useLocation();
  // Фильтры живут в query-строке — переносим их в карточку и обратно
  const cardTo = (number: string) => ({ pathname: `/arm/requests/${number}`, search: location.search });
  const toast = useToast();
  const now = useNow(30_000);
  const { filters, update, reset, query } = useArmFilters();
  const { data, error, isLoading, refetch } = useArmRequests({ ...query, page_size: 100 });
  const [exporting, setExporting] = useState(false);

  const c = data?.counts;
  const tabs = [
    { value: "", label: "Все", count: c?.all },
    { value: "new", label: "Новые", count: c?.new },
    { value: "assigned", label: "Назначены", count: c?.assigned },
    { value: "in_progress", label: "В работе", count: c?.in_progress },
    { value: "done", label: "Выполнены", count: c?.done },
    { value: "rejected", label: "Отклонены", count: c?.rejected },
  ];

  const exportXlsx = async () => {
    setExporting(true);
    try {
      await download("/arm/requests/export.xlsx", query, "requests.xlsx");
    } catch (e) {
      toast.error(e);
    } finally {
      setExporting(false);
    }
  };

  const items = data?.items ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold text-ink">Заявки</h1>
        <Button variant="secondary" onClick={() => void exportXlsx()} loading={exporting}>
          Выгрузить в Excel
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          items={tabs}
          value={filters.status}
          onChange={(v) => update({ status: v })}
          label="Статус заявок"
          separator=" · "
        />
        {c && c.unseen > 0 && (
          <button
            type="button"
            aria-pressed={filters.unseen === "1"}
            onClick={() => update({ unseen: filters.unseen === "1" ? "" : "1" })}
            className={cn(
              "inline-flex min-h-[38px] items-center gap-1.5 rounded-chip border px-3.5 text-[14px]",
              filters.unseen === "1"
                ? "border-danger bg-danger-tint font-semibold text-danger"
                : "border-danger-border bg-surface text-danger",
            )}
          >
            <EyeOff className="h-4 w-4" aria-hidden /> Не открыты исполнителем · {c.unseen}
          </button>
        )}
      </div>
      <FiltersBar filters={filters} update={update} reset={reset} />

      {isLoading && <SkeletonList rows={6} />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {!isLoading && !error && items.length === 0 && (
        <div className="rounded-card border border-border bg-surface">
          <EmptyState title="Заявок нет" text="Попробуйте изменить фильтры или период." />
        </div>
      )}
      {items.length > 0 && (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full min-w-[1040px] border-collapse text-left text-[15px]">
            <thead>
              <tr className="border-b border-border text-[12px] font-semibold text-muted">
                <th className="px-4 py-3">№</th>
                <th className="px-4 py-3">Поступила</th>
                <th className="px-4 py-3">Категория и адрес</th>
                <th className="px-4 py-3">Статус</th>
                <th className="px-4 py-3">На карте</th>
                <th className="px-4 py-3">Исполнитель</th>
                <th className="px-4 py-3">Ждёт</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Действие</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.number}
                  className={cn(
                    "border-b border-border last:border-0 hover:bg-[#FAFBFD]",
                    !item.verified && item.status === "NEW" && "bg-[#FBFCFE]",
                  )}
                >
                  <td className="whitespace-nowrap px-4 py-3 font-bold text-ink">
                    <Link to={cardTo(item.number)} className="text-ink no-underline hover:text-primary">
                      {item.number}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-2">
                    {formatDateTime(item.created_at, now)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-ink">{item.category.short_name}</div>
                    <div className="text-[14px] text-ink-2">{item.address}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={item.status as StatusCode} context="arm" size="sm" />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <OnMap item={item} />
                  </td>
                  <td className="px-4 py-3 text-ink">
                    <ContractorCell item={item} />
                  </td>
                  <td
                    className={cn(
                      "whitespace-nowrap px-4 py-3",
                      item.waiting_overdue ? "font-semibold text-danger" : "text-ink",
                    )}
                  >
                    {item.waiting_label ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {item.status === "NEW" && !item.verified ? (
                      <ButtonLink to={cardTo(item.number)} size="sm">
                        Проверить
                      </ButtonLink>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => navigate(cardTo(item.number))}
                      >
                        Открыть
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && data.total > items.length && (
            <div className="border-t border-border px-4 py-3 text-[13px] text-muted">
              Показаны первые {items.length} из {data.total}. Уточните фильтры или выгрузите всё в Excel.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
