import type { ButtonHTMLAttributes } from "react";

import { cn } from "../../lib/hooks";

/** Чип-переключатель (категории на карте и в чат-боте). */
export function Chip({
  selected,
  tone = "tint",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean; tone?: "tint" | "solid" }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "inline-flex min-h-[36px] items-center whitespace-nowrap rounded-chip border px-3 py-1.5 text-[14px] transition-colors",
        selected
          ? tone === "solid"
            ? "border-primary bg-primary font-semibold text-white"
            : "border-primary-border bg-primary-tint font-semibold text-primary-strong"
          : "border-border-strong bg-surface text-ink-2 hover:bg-bg",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
