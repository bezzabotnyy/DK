import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/hooks";

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-card border border-border bg-surface", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardTitle({
  children,
  className,
  as: Tag = "h2",
}: {
  children: ReactNode;
  className?: string;
  as?: "h1" | "h2" | "h3";
}) {
  return <Tag className={cn("text-[17px] font-semibold text-ink", className)}>{children}</Tag>;
}
