import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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

  if (!user) return null;
  const unread = data?.unread ?? 0;
  const items = data?.items.slice(0, 20) ?? [];

  return (
    <div className={cn("relative", className)} ref={ref}>
      <button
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
      {open && (
        <div
          role="dialog"
          aria-label="Уведомления"
          className="absolute right-0 top-full z-[1500] mt-2 w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-[14px] border border-border bg-surface text-ink shadow-pop"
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
