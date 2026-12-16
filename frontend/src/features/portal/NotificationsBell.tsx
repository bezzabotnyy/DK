import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { api } from "../../api/client";
import { keys, useNotifications } from "../../api/hooks";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime } from "../../lib/format";
import { cn } from "../../lib/hooks";
import type { StatusCode } from "../../lib/status";
import { useAuth } from "../auth/AuthProvider";

/** Колокольчик со счётчиком непрочитанных. Опрос раз в 10 секунд. */
export function NotificationsBell({ className, dark = false }: { className?: string; dark?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<{ top: number; left: number; width: number } | null>(null);
  const { data } = useNotifications(Boolean(user));
  const markRead = useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) => api("/notifications/read", { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.notifications }),
  });

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  // На телефоне поповер позиционируем от кнопки, но всегда прижимаем к краям экрана:
  // absolute right-0 у колокольчика у правого края давал отрицательный left.
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const button = buttonRef.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const width = Math.min(360, viewportWidth - 24);
      const left = Math.min(Math.max(12, rect.right - width), viewportWidth - 12 - width);
      setPanel({ top: Math.max(8, rect.bottom + 8), left, width });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  if (!user) return null;
  const unread = data?.unread ?? 0;
  const items = data?.items.slice(0, 20) ?? [];

  return (
    <div className={cn("relative", className)} ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={unread ? `Уведомления: ${unread} непрочитанных` : "Уведомления"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "relative flex h-10 w-10 items-center justify-center rounded-full",
          dark ? "text-white hover:bg-white/10" : "text-ink-2 hover:bg-bg-2",
        )}
      >
        <Bell className="h-5 w-5" aria-hidden />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && panel && (
        <div
          role="dialog"
          aria-label="Уведомления"
          style={{ top: panel.top, left: panel.left, width: panel.width }}
          className="fixed z-[1500] overflow-hidden rounded-[14px] border border-border bg-surface text-ink shadow-pop"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[15px] font-semibold">Уведомления</span>
            {unread > 0 && (
              <button
                type="button"
                className="text-[13px] font-semibold text-primary"
                onClick={() => markRead.mutate({ all: true })}
              >
                Прочитать все
              </button>
            )}
          </div>
          <ul className="max-h-[60vh] overflow-y-auto">
            {items.length === 0 && (
              <li className="px-4 py-6 text-center text-[14px] text-muted">Уведомлений пока нет</li>
            )}
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (!n.read_at) markRead.mutate({ ids: [n.id] });
                    setOpen(false);
                    if (n.link) navigate(n.link);
                  }}
                  className={cn(
                    "flex w-full flex-col gap-1 border-b border-border px-4 py-3 text-left hover:bg-bg",
                    !n.read_at && "bg-primary-tint/40",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold">{n.title}</span>
                    {!n.read_at && (
                      <span className="h-2 w-2 flex-none rounded-full bg-primary" aria-label="не прочитано" />
                    )}
                  </span>
                  {n.status && (
                    <StatusBadge status={n.status as StatusCode} size="sm" className="self-start" />
                  )}
                  <span className="text-[13px] text-ink-2">{n.body}</span>
                  <span className="text-[12px] text-muted">{formatDateTime(n.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
