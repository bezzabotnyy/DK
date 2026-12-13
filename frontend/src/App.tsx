import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";

import { SkeletonList } from "./components/ui/Feedback";
import { homeFor, useAuth } from "./features/auth/AuthProvider";
import { PortalLayout } from "./features/portal/PortalLayout";
import { MapPage } from "./features/portal/MapPage";

// Всё, кроме карты, грузится по требованию — начальный JS портала остаётся маленьким
const LoginPage = lazy(() => import("./features/auth/LoginPage"));
const RegisterPage = lazy(() => import("./features/auth/RegisterPage"));
const ChangePasswordPage = lazy(() => import("./features/auth/ChangePasswordPage"));
const CabinetPage = lazy(() => import("./features/portal/CabinetPage"));
const StatusPage = lazy(() => import("./features/portal/StatusPage"));
const HowItWorksPage = lazy(() => import("./features/portal/HowItWorksPage"));
const PrivacyPage = lazy(() => import("./features/portal/PrivacyPage"));
const ReportRoute = lazy(() => import("./features/bot/ReportRoute"));
const ArmLayout = lazy(() => import("./features/arm/ArmLayout"));
const RegistryPage = lazy(() => import("./features/arm/RegistryPage"));
const ArmCardPage = lazy(() => import("./features/arm/ArmCardPage"));
const ArmMapPage = lazy(() => import("./features/arm/ArmMapPage"));
const ContractorsPage = lazy(() => import("./features/arm/ContractorsPage"));
const ReportsPage = lazy(() => import("./features/arm/ReportsPage"));
const UsersPage = lazy(() => import("./features/arm/UsersPage"));
const SettingsPage = lazy(() => import("./features/arm/SettingsPage"));
const ExecutorPage = lazy(() => import("./features/executor/ExecutorPage"));

type Role = "resident" | "executor" | "manager" | "admin";

function Loading() {
  return (
    <div className="mx-auto w-full max-w-3xl p-6">
      <SkeletonList rows={4} />
    </div>
  );
}

/** Неавторизованный — на вход (с возвратом), чужая роль — на свою главную. Права всё равно проверяет сервер. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <Loading />;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (user.must_change_password && location.pathname !== "/change-password") {
    return <Navigate to={`/change-password?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user)} replace state={{ denied: true }} />;
  return <>{children}</>;
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<PortalLayout />}>
            <Route index element={<MapPage />} />
            <Route
              path="report"
              element={
                <RequireRole roles={["resident"]}>
                  <ReportRoute />
                </RequireRole>
              }
            />
            <Route
              path="cabinet"
              element={
                <RequireRole roles={["resident"]}>
                  <CabinetPage />
                </RequireRole>
              }
            />
            <Route
              path="cabinet/:number"
              element={
                <RequireRole roles={["resident"]}>
                  <CabinetPage />
                </RequireRole>
              }
            />
            <Route path="status" element={<StatusPage />} />
            <Route path="how-it-works" element={<HowItWorksPage />} />
            <Route path="privacy" element={<PrivacyPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
          </Route>
          <Route
            path="change-password"
            element={
              <RequireRole roles={["resident", "executor", "manager", "admin"]}>
                <ChangePasswordPage />
              </RequireRole>
            }
          />
          <Route
            path="executor"
            element={
              <RequireRole roles={["executor"]}>
                <ExecutorPage />
              </RequireRole>
            }
          />
          <Route
            path="executor/:number"
            element={
              <RequireRole roles={["executor"]}>
                <ExecutorPage />
              </RequireRole>
            }
          />
          <Route
            path="arm"
            element={
              <RequireRole roles={["manager", "admin"]}>
                <ArmLayout />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="requests" replace />} />
            <Route path="requests" element={<RegistryPage />} />
            <Route path="requests/:number" element={<ArmCardPage />} />
            <Route path="map" element={<ArmMapPage />} />
            <Route path="contractors" element={<ContractorsPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route
              path="users"
              element={
                <RequireRole roles={["admin"]}>
                  <UsersPage />
                </RequireRole>
              }
            />
            <Route
              path="settings"
              element={
                <RequireRole roles={["admin"]}>
                  <SettingsPage />
                </RequireRole>
              }
            />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="text-[22px] font-bold">Страница не найдена</div>
      <a href="/" className="font-semibold">
        На карту работ
      </a>
    </div>
  );
}
