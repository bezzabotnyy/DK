import { cn } from "../../lib/hooks";

export interface TabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
}

/** Вкладки-пилюли со счётчиками: активная — тёмная (как на макетах реестра и кабинета). */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
  separator = " ",
  className,
  scroll = false,
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  separator?: string;
  className?: string;
  scroll?: boolean;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex gap-2",
        scroll ? "no-scrollbar -mx-4 overflow-x-auto px-4" : "flex-wrap",
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={cn(
              "min-h-[38px] flex-none whitespace-nowrap rounded-chip border px-3.5 py-1.5 text-[14px] transition-colors",
              active
                ? "border-ink bg-ink font-semibold text-white"
                : "border-border-strong bg-surface text-ink-2 hover:bg-bg",
            )}
          >
            {item.label}
            {item.count !== undefined && `${separator}${item.count}`}
          </button>
        );
      })}
    </div>
  );
}

/** Сегментированный переключатель (АРМ исполнителя). */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex rounded-card bg-border p-1">
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={cn(
              "min-h-[40px] flex-1 rounded-button px-2 text-[14px] transition-colors",
              active ? "bg-surface font-semibold text-ink shadow-sm" : "text-ink-2",
            )}
          >
            {item.label}
            {item.count !== undefined && ` · ${item.count}`}
          </button>
        );
      })}
    </div>
  );
}
