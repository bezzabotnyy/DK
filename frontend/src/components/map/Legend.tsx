import { cn } from "../../lib/hooks";
import type { LegendItem } from "../../lib/status";

export function LegendMark({ item }: { item: LegendItem }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block h-2.5 w-2.5 flex-none",
        item.shape === "square" ? "rounded-[3px]" : "rounded-full",
      )}
      style={{ backgroundColor: item.color, opacity: item.disabled ? 0.45 : 1 }}
    />
  );
}

export function Legend({
  items,
  note,
  className,
}: {
  items: LegendItem[];
  note?: string;
  className?: string;
}) {
  return (
    <ul
      aria-label="Легенда карты"
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink", className)}
    >
      {items.map((item) => (
        <li key={item.key} className={cn("flex items-center gap-1.5", item.disabled && "text-muted")}>
          <LegendMark item={item} />
          {item.label}
          {item.disabled && <span className="text-[12px] text-muted"> · скоро</span>}
        </li>
      ))}
      {note && <li className="text-muted">{note}</li>}
    </ul>
  );
}
