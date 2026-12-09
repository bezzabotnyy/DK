import { AlertCircle, CheckCircle2, Inbox, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { ApiRequestError } from "../../api/client";
import { cn } from "../../lib/hooks";

// --- Toast ---------------------------------------------------------------------------------

interface ToastItem {
  id: number;
  kind: "error" | "success" | "info";
  text: string;
}

const ToastContext = createContext<{ push: (kind: ToastItem["kind"], text: string) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((kind: ToastItem["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(
      () => setItems((prev) => prev.filter((t) => t.id !== id)),
      kind === "error" ? 7000 : 4000,
    );
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[3000] flex flex-col items-center gap-2 px-4 lg:bottom-6"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto flex max-w-md items-start gap-2 rounded-card px-4 py-3 text-[14px] shadow-pop",
              t.kind === "error" ? "bg-danger text-white" : "bg-ink text-white",
            )}
          >
            {t.kind === "error" ? (
              <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
            )}
            <span>{t.text}</span>
            <button
              type="button"
              aria-label="Закрыть уведомление"
              className="ml-2 opacity-80 hover:opacity-100"
              onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast вне ToastProvider");
  return useMemo(
    () => ({
      error: (e: unknown) =>
        ctx.push(
          "error",
          e instanceof ApiRequestError || e instanceof Error ? e.message : "Что-то пошло не так",
        ),
      success: (text: string) => ctx.push("success", text),
      info: (text: string) => ctx.push("info", text),
    }),
    [ctx],
  );
}

// --- Пустое состояние, скелетон, ошибка ----------------------------------------------------

export function EmptyState({
  title,
  text,
  action,
  icon,
  className,
}: {
  title: string;
  text?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-2 px-6 py-10 text-center", className)}>
      <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-bg-2 text-ink-2">
        {icon ?? <Inbox className="h-6 w-6" aria-hidden />}
      </div>
      <div className="text-[16px] font-semibold text-ink">{title}</div>
      {text && <div className="max-w-sm text-[14px] text-muted">{text}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-[10px] bg-bg-2", className)} />;
}

export function SkeletonList({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3", className)} aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-20 w-full" />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const text = error instanceof Error ? error.message : "Не удалось загрузить данные";
  return (
    <EmptyState
      icon={<AlertCircle className="h-6 w-6 text-danger" aria-hidden />}
      title="Не удалось загрузить"
      text={text}
      action={
        onRetry && (
          <button type="button" className="font-semibold text-primary" onClick={onRetry}>
            Повторить
          </button>
        )
      }
    />
  );
}

/** Показать тост с текстом ошибки при её появлении (для запросов вне форм). */
export function useErrorToast(error: unknown) {
  const toast = useToast();
  useEffect(() => {
    if (error) toast.error(error);
  }, [error, toast]);
}
