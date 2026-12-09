import { forwardRef, type SelectHTMLAttributes } from "react";

import { cn } from "../../lib/hooks";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      className={cn(
        "w-full rounded-input border border-border-strong bg-surface px-3 py-2.5 text-[15px] font-medium text-ink",
        "focus:border-primary disabled:opacity-60",
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
});
