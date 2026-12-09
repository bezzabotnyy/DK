import { Link } from "react-router";

import { cn } from "../../lib/hooks";
import { initials } from "../../lib/format";

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex h-9 w-9 flex-none items-center justify-center rounded-[10px] bg-primary",
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        aria-hidden
        fill="none"
        stroke="#fff"
        strokeWidth={2}
        strokeLinecap="round"
      >
        <path d="M8 20 10.5 4M16 20 13.5 4M12 6v2M12 11v2M12 16v2" />
      </svg>
    </span>
  );
}

export function Logo({
  subtitle = "Кострома",
  to = "/",
  dark = false,
}: {
  subtitle?: string;
  to?: string;
  dark?: boolean;
}) {
  return (
    <Link to={to} className="flex items-center gap-2.5" aria-label="Дорожный Контроль — на главную">
      <LogoMark />
      <span className="flex flex-col leading-tight">
        <span className={cn("text-[17px] font-bold", dark ? "text-white" : "text-ink")}>
          Дорожный Контроль
        </span>
        <span className={cn("text-[12px]", dark ? "text-muted-3" : "text-muted")}>{subtitle}</span>
      </span>
    </Link>
  );
}

export function Avatar({
  name,
  className,
  dark = false,
}: {
  name: string;
  className?: string;
  dark?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-8 w-8 flex-none items-center justify-center rounded-full text-[12px] font-bold",
        dark ? "bg-sidebar-active text-white" : "bg-primary-tint text-primary-strong",
        className,
      )}
    >
      {initials(name) || "?"}
    </span>
  );
}
