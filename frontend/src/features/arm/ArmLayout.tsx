import { LogOut, Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";

import { useArmBadge } from "../../api/hooks";
import { Avatar, LogoMark } from "../../components/ui/Brand";
import { UserMenu } from "../../components/ui/UserMenu";
import { cn } from "../../lib/hooks";
import { ROLE_LABELS } from "../../lib/status";
import { useAuth } from "../auth/AuthProvider";

/** АРМ: тёмный сайдбар; при ширине меньше 1024 px сворачивается в меню. */
export default function ArmLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const isAdmin = user?.role === "admin";
  const { data: badge } = useArmBadge(Boolean(user));

  useEffect(() => setOpen(false), [location.pathname]);

  // Открытое меню ведёт себя как диалог: Escape закрывает, фон не прокручивается
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const body = document.body;
    const previousOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      body.style.overflow = previousOverflow;
    };
  }, [open]);

  const items = [
    { to: "/arm/requests", label: "Заявки", badge: badge?.unverified },
    { to: "/arm/map", label: "Карта заявок" },
    { to: "/arm/contractors", label: "Исполнители и улицы" },
    { to: "/arm/reports", label: "Отчёты" },
    ...(isAdmin
      ? [
          { to: "/arm/users", label: "Пользователи и роли" },
          { to: "/arm/settings", label: "Настройки" },
        ]
      : []),
  ];

  const sidebar = (
    <div className="flex h-full flex-col bg-ink px-3.5 py-5 text-white">
      <div className="flex items-start gap-2.5 px-2">
        <LogoMark className="h-[30px] w-[30px] rounded-[8px]" />
        <div className="leading-tight">
          <div className="text-[16px] font-bold">
            Дорожный
            <br />
            Контроль
          </div>
          <div className="mt-0.5 text-[12px] text-muted-3">
            {isAdmin ? "АРМ администратора" : "АРМ менеджера"}
          </div>
        </div>
      </div>
      <nav aria-label="Разделы АРМ" className="mt-6 flex flex-col gap-1.5">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              cn(
                "flex items-center justify-between rounded-[10px] px-3 py-2.5 text-[15px] no-underline hover:text-white",
                isActive
                  ? "bg-sidebar-active font-semibold text-white"
                  : "text-[#D6DDE7] hover:bg-sidebar-active/60",
              )
            }
          >
            {item.label}
            {item.badge ? (
              <span
                className="rounded-chip bg-primary px-2 py-0.5 text-[12px] font-bold text-white"
                aria-label={`${item.badge} новых`}
              >
                {item.badge}
              </span>
            ) : null}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto border-t border-sidebar-active pt-4">
        <div className="flex items-center gap-2.5 px-2">
          <Avatar name={user?.full_name ?? ""} dark />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[14px] font-medium">{user?.full_name}</div>
            <div className="text-[12px] text-muted-3">{user ? ROLE_LABELS[user.role] : ""}</div>
          </div>
          <button
            type="button"
            onClick={() => void logout().then(() => navigate("/login"))}
            aria-label="Выйти"
            className="rounded-[8px] p-2 text-muted-3 hover:bg-sidebar-active hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] bg-bg">
      <aside className="sticky top-0 hidden h-[100dvh] w-[221px] flex-none lg:block">{sidebar}</aside>
      {open && (
        <div
          className="fixed inset-0 z-[2000] flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Меню АРМ"
        >
          <div className="relative w-[260px] max-w-[85vw]">
            {sidebar}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Закрыть меню"
              className="absolute right-2 top-2 rounded-full bg-sidebar-active p-1.5 text-white hover:bg-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            className="flex-1 bg-ink/40"
            aria-label="Закрыть меню"
            onClick={() => setOpen(false)}
          />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-border bg-ink px-4 py-3 text-white lg:hidden">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Открыть меню"
            aria-expanded={open}
            className="rounded-[8px] p-1.5 hover:bg-sidebar-active"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <span className="min-w-0 flex-1 truncate font-semibold">Дорожный Контроль · АРМ</span>
          {badge?.unverified ? (
            <span className="flex-none rounded-chip bg-primary px-2 py-0.5 text-[12px] font-bold">
              {badge.unverified} новых
            </span>
          ) : null}
          <UserMenu dark compact hideArmLink logoutTo="/login" />
        </div>
        <main className="min-w-0 flex-1 px-4 py-5 md:px-7 md:py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
