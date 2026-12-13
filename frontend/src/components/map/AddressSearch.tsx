import { useQuery } from "@tanstack/react-query";
import { Loader2, MapPin, Search } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { api } from "../../api/client";
import type { GeoResult, GeoSearch } from "../../api/types";
import { cn, useDebounced } from "../../lib/hooks";
import { fieldClass } from "../ui/Input";

/** Поиск адреса через прокси бэкенда (Nominatim с офлайн-фолбэком по справочнику улиц). */
export function AddressSearch({
  onPick,
  placeholder = "Улица, дом",
  className,
  inputClassName,
  label = "Найти адрес",
  hideLabel = false,
}: {
  onPick: (result: GeoResult) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  label?: string;
  hideLabel?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const debounced = useDebounced(query.trim(), 400);
  const listId = useId();
  const { data, isFetching } = useQuery({
    queryKey: ["geo-search", debounced],
    queryFn: () => api<GeoSearch>("/geo/search", { query: { q: debounced } }),
    enabled: debounced.length >= 3,
    staleTime: 600_000,
  });
  const items = debounced.length >= 3 ? (data?.items ?? []) : [];
  // Новый список короче прежнего — подсветка не должна съезжать за его границу
  useEffect(() => setActive(0), [debounced, items.length]);

  const pick = (item: GeoResult) => {
    setQuery(item.label);
    setOpen(false);
    onPick(item);
  };

  return (
    <div className={cn("relative", className)}>
      <label className={cn("flex flex-col gap-1.5 text-[13px] font-medium text-muted", hideLabel && "gap-0")}>
        <span className={cn(hideLabel && "sr-only")}>{label}</span>
        <span className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            role="combobox"
            aria-expanded={open && items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            value={query}
            placeholder={placeholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, items.length - 1));
              else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
              else if (e.key === "Enter" && items[active]) {
                e.preventDefault();
                pick(items[active]);
              }
            }}
            className={cn(fieldClass, "pl-9", inputClassName)}
          />
          {isFetching && (
            <Loader2
              className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted"
              aria-hidden
            />
          )}
        </span>
      </label>
      {open && debounced.length >= 3 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-[1200] mt-1 max-h-72 overflow-y-auto rounded-[12px] border border-border bg-surface py-1 shadow-pop"
        >
          {items.length === 0 && !isFetching && (
            <li className="px-3 py-2.5 text-[14px] text-muted">Ничего не найдено</li>
          )}
          {items.map((item, i) => (
            <li
              key={`${item.label}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(item);
              }}
              className={cn(
                "flex cursor-pointer items-start gap-2 px-3 py-2.5 text-[14px] text-ink",
                i === active && "bg-primary-tint",
              )}
            >
              <MapPin className="mt-0.5 h-4 w-4 flex-none text-primary" aria-hidden />
              <span>
                {item.label}
                {!item.in_city && <span className="ml-1 text-[12px] text-danger">· за пределами города</span>}
                {item.approximate && <span className="ml-1 text-[12px] text-muted">· приблизительно</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
