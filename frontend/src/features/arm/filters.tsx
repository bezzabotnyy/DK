import { useMemo } from "react";
import { useSearchParams } from "react-router";

import { useCategories, useContractors } from "../../api/hooks";
import { Field, Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { cn } from "../../lib/hooks";

export interface ArmFilters {
  status: string;
  number: string;
  category_id: string;
  contractor_id: string;
  period: string;
  from: string;
  to: string;
  unseen: string;
}

const DEFAULTS: ArmFilters = {
  status: "",
  number: "",
  category_id: "",
  contractor_id: "",
  period: "7d",
  from: "",
  to: "",
  unseen: "",
};

/** Фильтры реестра хранятся в URL — ссылку можно переслать коллеге. */
export function useArmFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => {
    const out = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as (keyof ArmFilters)[]) {
      const v = params.get(key);
      if (v !== null) out[key] = v;
    }
    return out;
  }, [params]);

  const update = (patch: Partial<ArmFilters>) => {
    const next = { ...filters, ...patch };
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) {
      if (v && v !== DEFAULTS[k as keyof ArmFilters]) sp.set(k, v);
      else if (k === "period" && v !== DEFAULTS.period) sp.set(k, v || "all");
    }
    setParams(sp, { replace: true });
  };

  const reset = () => setParams(new URLSearchParams(), { replace: true });

  /** Параметры запроса к API (period=all — без ограничения). */
  const query = useMemo(
    () => ({
      status: filters.status || undefined,
      number: filters.number.trim() || undefined,
      category_id: filters.category_id || undefined,
      contractor_id: filters.contractor_id || undefined,
      period: filters.period && filters.period !== "all" ? filters.period : undefined,
      from: filters.period === "custom" ? filters.from || undefined : undefined,
      to: filters.period === "custom" ? filters.to || undefined : undefined,
      unseen: filters.unseen === "1" ? true : undefined,
    }),
    [filters],
  );

  return { filters, update, reset, query };
}

export function FiltersBar({
  filters,
  update,
  reset,
  showNumber = true,
  className,
}: {
  filters: ArmFilters;
  update: (patch: Partial<ArmFilters>) => void;
  reset: () => void;
  showNumber?: boolean;
  className?: string;
}) {
  const { data: categories } = useCategories();
  const { data: contractors } = useContractors();
  return (
    <div
      className={cn(
        "flex flex-wrap items-end gap-2.5 rounded-card border border-border bg-surface p-3.5",
        className,
      )}
    >
      {showNumber && (
        <Field label="Номер заявки" className="min-w-[150px] flex-1">
          <Input
            value={filters.number}
            placeholder="2026-..."
            onChange={(e) => update({ number: e.target.value })}
            className="bg-surface py-2"
          />
        </Field>
      )}
      <Field label="Категория" className="min-w-[170px] flex-1">
        <Select
          value={filters.category_id}
          onChange={(e) => update({ category_id: e.target.value })}
          className="py-2"
        >
          <option value="">Все категории</option>
          {(categories ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Исполнитель" className="min-w-[200px] flex-1">
        <Select
          value={filters.contractor_id}
          onChange={(e) => update({ contractor_id: e.target.value })}
          className="py-2"
        >
          <option value="">Все исполнители</option>
          {(contractors?.items ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Период" className="min-w-[180px] flex-1">
        <Select value={filters.period} onChange={(e) => update({ period: e.target.value })} className="py-2">
          <option value="today">Сегодня</option>
          <option value="7d">Последние 7 дней</option>
          <option value="30d">Последние 30 дней</option>
          <option value="all">За всё время</option>
          <option value="custom">Свой интервал</option>
        </Select>
      </Field>
      {filters.period === "custom" && (
        <>
          <Field label="С" className="w-[150px]">
            <Input
              type="date"
              value={filters.from}
              onChange={(e) => update({ from: e.target.value })}
              className="bg-surface py-2"
            />
          </Field>
          <Field label="По" className="w-[150px]">
            <Input
              type="date"
              value={filters.to}
              onChange={(e) => update({ to: e.target.value })}
              className="bg-surface py-2"
            />
          </Field>
        </>
      )}
      <button
        type="button"
        onClick={reset}
        className="px-3 py-2.5 text-[15px] font-semibold text-primary hover:text-primary-hover"
      >
        Сбросить
      </button>
    </div>
  );
}
