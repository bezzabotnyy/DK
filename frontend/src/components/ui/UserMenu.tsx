import { LogOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { cn } from "../../lib/hooks";
import { ROLE_LABELS } from "../../lib/status";
import { homeFor, useAuth } from "../../features/auth/AuthProvider";
import { Avatar } from "./Brand";

/** Меню профиля: в шапке портала/АРМ, компактной кнопкой или пунктом нижнего меню. */
export function UserMenu({
  dark = false,
  compact = false,
  bottom = false,
  hideArmLink = false,
  logoutTo = "/",
}: {
  dark?: boolean;
  compact?: boolean;
  bottom?: boolean;
  hideArmLink?: boolean;
  logoutTo?: string;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  if (!user) return null;
  return (
    <div className={cn("relative", bottom && "flex flex-1")} ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact || bottom ? `Профиль: ${user.full_name}` : undefined}
        title={compact || bottom ? user.full_name : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          bottom
            ? "flex w-full flex-col items-center gap-1 py-2 text-[12px] text-ink-2 no-underline"
            : compact
              ? cn(
                  "flex h-10 w-10 items-center justify-center rounded-full p-0",
                  dark ? "text-white hover:bg-white/10" : "text-ink hover:bg-bg",
                )
              : "flex items-center gap-2 rounded-button px-2 py-1.5 text-[15px] font-medium text-ink hover:bg-bg",
        )}
      >
        <Avatar
          name={user.full_name}
          dark={dark}
          className={bottom ? "h-6 w-6 text-[10px]" : undefined}
        />
        {bottom ? (
          <span>Профиль</span>
        ) : !compact ? (
          <span className="max-w-[160px] truncate">{user.full_name}</span>
        ) : null}
      </button>
      {open && (
        <div
          role="menu"
          className={cn(
            "absolute right-0 z-[1500] w-56 rounded-[12px] border border-border bg-surface py-1 text-ink shadow-pop",
            bottom ? "bottom-full mb-2" : "top-full mt-1",
          )}
        >
          <div className="px-3 py-2 text-[13px] text-muted">{ROLE_LABELS[user.role]}</div>
          {!hideArmLink && user.role !== "resident" && (
            <button
              role="menuitem"
              type="button"
              className="block w-full px-3 py-2 text-left text-[14px] text-ink hover:bg-bg"
              onClick={() => navigate(homeFor(user))}
            >
              {user.role === "executor" ? "АРМ исполнителя" : "Перейти в АРМ"}
            </button>
          )}
          <button
            role="menuitem"
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] text-ink hover:bg-bg"
            onClick={() => void logout().then(() => navigate(logoutTo))}
          >
            <LogOut className="h-4 w-4" aria-hidden /> Выйти
          </button>
        </div>
      )}
    </div>
  );
}
