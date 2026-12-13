import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";

import { useCategories, useContractors } from "../../api/hooks";
import { Field, Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { cn, useDebounced } from "../../lib/hooks";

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

/**
 * Что не так со «своим интервалом». Пока интервал не задан целиком, фильтр по датам
 * не применяется — и об этом нужно сказать, иначе «все заявки» выглядят как результат фильтра.
 */
export function customRangeNotice(f: ArmFilters): string | null {
  if (f.period !== "custom") return null;
  if (!f.from || !f.to) return "Выберите обе даты интервала — пока показаны все заявки";
  if (f.from > f.to) return "Дата «С» позже даты «По» — интервал не применён";
  return null;
}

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
  const query = useMemo(() => {
    const customReady = filters.period === "custom" && customRangeNotice(filters) === null;
    return {
      status: filters.status || undefined,
      number: filters.number.trim() || undefined,
      category_id: filters.category_id || undefined,
      contractor_id: filters.contractor_id || undefined,
      period: customReady
        ? "custom"
        : filters.period && filters.period !== "all" && filters.period !== "custom"
          ? filters.period
          : undefined,
      from: customReady ? filters.from || undefined : undefined,
      to: customReady ? filters.to || undefined : undefined,
      unseen: filters.unseen === "1" ? true : undefined,
    };
  }, [filters]);

  return { filters, update, reset, query };
}

/** Номер заявки: запрос и URL обновляются после паузы в наборе, а не на каждую цифру. */
function NumberFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const debounced = useDebounced(text, 300);
  const sent = useRef(value);
  useEffect(() => {
    if (debounced === sent.current) return;
    sent.current = debounced;
    onChange(debounced);
  }, [debounced, onChange]);
  useEffect(() => {
    // «Сбросить», «Назад» и переход по ссылке меняют URL — подхватываем значение
    if (value === sent.current) return;
    sent.current = value;
    setText(value);
  }, [value]);
  return (
    <Input
      value={text}
      placeholder="2026-..."
      onChange={(e) => setText(e.target.value)}
      className="bg-surface py-2"
    />
  );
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
  const notice = customRangeNotice(filters);
  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          "flex flex-wrap items-end gap-2.5 rounded-card border border-border bg-surface p-3.5",
          className,
        )}
      >
        {showNumber && (
          <Field label="Номер заявки" className="min-w-[150px] flex-1">
            <NumberFilter value={filters.number} onChange={(number) => update({ number })} />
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
          <Select
            value={filters.period}
            onChange={(e) => update({ period: e.target.value })}
            className="py-2"
          >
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
      {notice && (
        <p role="status" className="px-1 text-[13px] font-medium text-danger">
          {notice}
        </p>
      )}
    </div>
  );
}
