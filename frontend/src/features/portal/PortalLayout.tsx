import { FileText, Map as MapIcon, Plus } from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router";

import { Logo } from "../../components/ui/Brand";
import { ButtonLink } from "../../components/ui/Button";
import { UserMenu } from "../../components/ui/UserMenu";
import { cn } from "../../lib/hooks";
import { useAuth } from "../auth/AuthProvider";
import { NotificationsBell } from "./NotificationsBell";

const navItems = [
  { to: "/", label: "Карта работ", end: true },
  { to: "/cabinet", label: "Мои заявки" },
  { to: "/how-it-works", label: "Как это работает" },
];

function DesktopHeader() {
  const { user, status } = useAuth();
  return (
    <header className="hidden flex-wrap items-center gap-x-8 gap-y-3 border-b border-border bg-surface px-7 py-3.5 md:flex">
      <Logo />
      <nav aria-label="Разделы" className="flex flex-wrap gap-1.5">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                "rounded-[8px] px-3.5 py-2 text-[15px] no-underline",
                isActive
                  ? "bg-primary-tint font-semibold text-primary-strong"
                  : "font-medium text-ink-2 hover:bg-bg hover:text-ink",
              )
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="ml-auto flex flex-wrap items-center gap-2.5">
        <ButtonLink to="/report" icon={<Plus className="h-5 w-5" aria-hidden />} className="px-[18px]">
          Сообщить о проблеме
        </ButtonLink>
        {user ? (
          <>
            <NotificationsBell />
            <UserMenu />
          </>
        ) : status === "guest" ? (
          <ButtonLink to="/login" variant="secondary">
            Войти
          </ButtonLink>
        ) : null}
      </div>
    </header>
  );
}

function MobileBottomNav() {
  const item = "flex flex-1 flex-col items-center gap-1 py-2 text-[12px] no-underline";
  return (
    <nav
      aria-label="Основное меню"
      className="fixed inset-x-0 bottom-0 z-[1100] flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <NavLink
        to="/"
        end
        className={({ isActive }) => cn(item, isActive ? "font-semibold text-primary-strong" : "text-ink-2")}
      >
        <MapIcon className="h-5 w-5" aria-hidden />
        Карта
      </NavLink>
      <NavLink to="/report" className={cn(item, "font-semibold text-ink")}>
        <span className="-mt-0.5 flex h-8 w-10 items-center justify-center rounded-[10px] bg-primary text-white">
          <Plus className="h-5 w-5" aria-hidden />
        </span>
        Сообщить
      </NavLink>
      <NavLink
        to="/cabinet"
        className={({ isActive }) => cn(item, isActive ? "font-semibold text-primary-strong" : "text-ink-2")}
      >
        <FileText className="h-5 w-5" aria-hidden />
        Мои заявки
      </NavLink>
      <UserMenu bottom />
    </nav>
  );
}

/** Портал: шапка на компьютере, нижнее меню на телефоне. Чат-бот на телефоне — полноэкранный, без меню. */
export function PortalLayout() {
  const location = useLocation();
  const fullscreen = location.pathname.startsWith("/report") || /^\/cabinet\/.+/.test(location.pathname);
  // Карта на компьютере занимает ровно экран: список «Работы рядом» прокручивается внутри
  const mapScreen = location.pathname === "/" || location.pathname.startsWith("/report");
  return (
    <div className={cn("flex flex-col bg-bg", mapScreen ? "min-h-[100dvh] md:h-[100dvh]" : "min-h-[100dvh]")}>
      <DesktopHeader />
      <main
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          !fullscreen && "pb-[72px] md:pb-0",
          mapScreen && "md:overflow-hidden",
        )}
      >
        <Outlet />
      </main>
      {!fullscreen && <MobileBottomNav />}
    </div>
  );
}
