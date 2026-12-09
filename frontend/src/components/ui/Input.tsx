import { forwardRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

import { cn } from "../../lib/hooks";

export const fieldClass =
  "w-full rounded-input border border-border-strong bg-[#F9FAFC] px-3 py-2.5 text-[15px] text-ink " +
  "placeholder:text-muted-2 focus:border-primary focus:bg-surface disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(fieldClass, className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={cn(fieldClass, "min-h-[90px] resize-y", className)} {...rest} />;
  },
);

/** Поле с подписью и ошибкой. */
export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  error?: string | null;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5 text-[13px] font-medium text-muted", className)}>
      <span>{label}</span>
      {children}
      {error ? (
        <span role="alert" className="text-[13px] font-normal text-danger">
          {error}
        </span>
      ) : hint ? (
        <span className="text-[12px] font-normal text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

export function Checkbox({
  label,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2.5 text-[15px] text-ink", className)}>
      <input type="checkbox" className="h-[18px] w-[18px] flex-none accent-primary" {...rest} />
      <span>{label}</span>
    </label>
  );
}
