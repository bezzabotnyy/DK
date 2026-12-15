import { Loader2 } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link, type LinkProps } from "react-router";

import { cn } from "../../lib/hooks";

type Variant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "dangerOutline" | "link";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 font-semibold rounded-button transition-colors " +
  "disabled:cursor-not-allowed select-none whitespace-nowrap";

const variants: Record<Variant, string> = {
  primary:
    "bg-primary text-white hover:bg-primary-hover hover:text-white disabled:bg-border-3 disabled:text-white",
  secondary: "bg-surface text-ink border border-border-strong hover:bg-bg disabled:text-muted-2",
  outline: "bg-surface text-primary border border-primary hover:bg-primary-tint disabled:opacity-50",
  ghost: "text-ink-2 hover:bg-bg-2 disabled:text-muted-2",
  danger: "bg-danger text-white hover:bg-[#8A2222] disabled:opacity-50",
  dangerOutline:
    "bg-surface text-danger border border-danger-border hover:bg-danger-tint disabled:opacity-50",
  link: "text-primary hover:text-primary-hover px-0 py-0 font-semibold",
};

const sizes: Record<Size, string> = {
  sm: "text-[13px] px-3 py-1.5 min-h-[34px]",
  md: "text-[15px] px-4 py-2.5 min-h-[42px]",
  lg: "text-[16px] px-5 py-3 min-h-[48px]",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    loading,
    icon,
    block,
    className,
    children,
    disabled,
    type = "button",
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(base, variants[variant], variant !== "link" && sizes[size], block && "w-full", className)}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function ButtonLink({
  variant = "primary",
  size = "md",
  icon,
  block,
  className,
  children,
  ...rest
}: LinkProps & { variant?: Variant; size?: Size; icon?: ReactNode; block?: boolean }) {
  return (
    <Link
      className={cn(base, variants[variant], variant !== "link" && sizes[size], block && "w-full", className)}
      {...rest}
    >
      {icon}
      {children}
    </Link>
  );
}
