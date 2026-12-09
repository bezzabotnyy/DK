import { cn } from "../../lib/hooks";
import { statusLabel, statusStyle, type StatusCode } from "../../lib/status";

export function StatusBadge({
  status,
  verified = false,
  context = "public",
  size = "md",
  className,
}: {
  status: StatusCode;
  verified?: boolean;
  context?: "public" | "arm";
  size?: "sm" | "md";
  className?: string;
}) {
  const style = statusStyle(status, context === "public" && verified);
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-chip font-semibold whitespace-nowrap",
        size === "sm" ? "px-2 py-0.5 text-[12px]" : "px-3 py-1 text-[13px]",
        className,
      )}
      style={{ backgroundColor: style.bg, color: style.fg }}
    >
      {statusLabel(status, verified, context)}
    </span>
  );
}

export function StatusDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block h-2.5 w-2.5 flex-none rounded-full", className)}
      style={{ backgroundColor: color }}
    />
  );
}
