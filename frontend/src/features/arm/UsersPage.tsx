import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";

import { api } from "../../api/client";
import { useAdminUsers, useContractors } from "../../api/hooks";
import type { AdminUser } from "../../api/types";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { EmptyState, SkeletonList, useToast } from "../../components/ui/Feedback";
import { Field, Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { Tabs } from "../../components/ui/Tabs";
import { formatDateTime } from "../../lib/format";
import { useDebounced, useDocumentTitle } from "../../lib/hooks";
import { ROLE_LABELS } from "../../lib/status";
import { useAuth } from "../auth/AuthProvider";

type StaffRole = "executor" | "manager" | "admin";

function randomPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function UserModal({ user, onClose }: { user: AdminUser | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: contractors } = useContractors();
  const [email, setEmail] = useState(user?.email ?? "");
  const [fullName, setFullName] = useState(user?.full_name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [role, setRole] = useState<StaffRole>((user?.role as StaffRole) ?? "manager");
  const [contractorId, setContractorId] = useState(user?.contractor?.id ?? "");
  const [password, setPassword] = useState(user ? "" : randomPassword());
  const isResident = user?.role === "resident";
  // Отключённую организацию сотрудника нельзя скрывать: иначе селект выглядит пустым,
  // а сохранение любого поля падает с «организация не найдена или неактивна».
  const contractorOptions: { id: string; name: string; active: boolean }[] = (contractors?.items ?? [])
    .filter((c) => c.is_active)
    .map((c) => ({ id: c.id, name: c.name, active: true }));
  const currentContractor = user?.contractor ?? null;
  if (currentContractor && !contractorOptions.some((o) => o.id === currentContractor.id)) {
    contractorOptions.push({
      id: currentContractor.id,
      name: `${currentContractor.name} · отключена`,
      active: false,
    });
  }
  const contractorInactive = contractorOptions.some((o) => o.id === contractorId && !o.active);

  const save = useMutation({
    mutationFn: () =>
      user
        ? api<AdminUser>(`/admin/users/${user.id}`, {
            method: "PATCH",
            body: {
              full_name: fullName,
              phone: phone || null,
              ...(isResident
                ? {}
                : { role, contractor_id: role === "executor" ? contractorId || null : null }),
              ...(password ? { reset_password: password } : {}),
            },
          })
        : api<AdminUser>("/admin/users", {
            body: {
              email,
              full_name: fullName,
              phone: phone || null,
              role,
              contractor_id: role === "executor" ? contractorId || null : null,
              password,
            },
          }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      toast.success(
        password
          ? `Сохранено. Временный пароль: ${password} — передайте его сотруднику, при входе он его сменит`
          : "Сохранено",
      );
      onClose();
    },
    onError: (e) => toast.error(e),
  });

  return (
    <Modal
      title={user ? `Пользователь: ${user.full_name}` : "Новый сотрудник"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button
            onClick={() => save.mutate()}
            loading={save.isPending}
            disabled={
              !fullName.trim() ||
              (!user && !email.trim()) ||
              (role === "executor" && !contractorId && !isResident)
            }
          >
            Сохранить
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="E-mail (логин)">
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={Boolean(user)}
          />
        </Field>
        <Field label="Имя">
          <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </Field>
        <Field label="Телефон">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        {!isResident && (
          <Field label="Роль">
            <Select value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
              <option value="manager">Менеджер</option>
              <option value="executor">Исполнитель</option>
              <option value="admin">Администратор</option>
            </Select>
          </Field>
        )}
        {role === "executor" && !isResident && (
          <Field
            label="Организация"
            hint={contractorInactive ? "Организация отключена — выберите другую, иначе сохранить не получится" : undefined}
          >
            <Select value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
              <option value="">Выберите организацию</option>
              {contractorOptions.map((c) => (
                <option key={c.id} value={c.id} disabled={!c.active}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label={user ? "Сбросить пароль (необязательно)" : "Временный пароль"}
          hint="При первом входе пользователь должен будет сменить пароль"
        >
          <div className="flex gap-2">
            <Input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={user ? "оставьте пустым, чтобы не менять" : ""}
            />
            <Button variant="secondary" onClick={() => setPassword(randomPassword())}>
              Сгенерировать
            </Button>
          </div>
        </Field>
      </div>
    </Modal>
  );
}

export default function UsersPage() {
  useDocumentTitle("Пользователи и роли");
  const { user: me } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [role, setRole] = useState("staff");
  const [q, setQ] = useState("");
  const debounced = useDebounced(q, 300);
  const [editing, setEditing] = useState<AdminUser | null | "new">(null);
  const { data, isLoading } = useAdminUsers({
    role: role === "staff" ? undefined : role,
    staff_only: role === "staff" ? true : undefined,
    q: debounced || undefined,
    page_size: 200,
  });
  const toggle = useMutation({
    mutationFn: (u: AdminUser) =>
      api(`/admin/users/${u.id}`, { method: "PATCH", body: { is_active: !u.is_active } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
    onError: (e) => toast.error(e),
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold text-ink">Пользователи и роли</h1>
        <Button icon={<Plus className="h-4 w-4" aria-hidden />} onClick={() => setEditing("new")}>
          Создать сотрудника
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          label="Роль"
          value={role}
          onChange={setRole}
          items={[
            { value: "staff", label: "Сотрудники" },
            { value: "manager", label: "Менеджеры" },
            { value: "executor", label: "Исполнители" },
            { value: "admin", label: "Администраторы" },
            { value: "resident", label: "Жители" },
          ]}
        />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Поиск по имени или e-mail"
          className="max-w-[280px] bg-surface py-2"
          aria-label="Поиск пользователей"
        />
      </div>
      {isLoading ? (
        <SkeletonList rows={5} />
      ) : (data?.items.length ?? 0) === 0 ? (
        <Card>
          <EmptyState title="Никого не найдено" />
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full min-w-[860px] text-left text-[15px]">            <thead>
              <tr className="border-b border-border text-[12px] font-semibold text-muted">
                <th className="px-4 py-3">Имя</th>
                <th className="px-4 py-3">E-mail</th>
                <th className="px-4 py-3">Роль</th>
                <th className="px-4 py-3">Организация</th>
                <th className="px-4 py-3">Последний вход</th>
                <th className="px-4 py-3">Статус</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Действия</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-semibold text-ink">{u.full_name}</td>
                  <td className="px-4 py-3 text-ink-2">{u.email}</td>
                  <td className="px-4 py-3">{ROLE_LABELS[u.role]}</td>
                  <td className="px-4 py-3 text-ink-2">{u.contractor?.name ?? "—"}</td>
                  <td className="px-4 py-3 text-ink-2">
                    {u.last_login_at ? formatDateTime(u.last_login_at) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    {u.is_active ? (
                      <span className="text-success">
                        {u.must_change_password ? "ждёт смены пароля" : "активен"}
                      </span>
                    ) : (
                      <span className="text-danger">отключён</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>
                      Изменить
                    </Button>{" "}
                    {u.id !== me?.id && (
                      <Button
                        size="sm"
                        variant={u.is_active ? "dangerOutline" : "outline"}
                        onClick={() => toggle.mutate(u)}
                      >
                        {u.is_active ? "Отключить" : "Включить"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && data.total > data.items.length && (
            <div className="border-t border-border px-4 py-3 text-[13px] text-muted">
              Показаны первые {data.items.length} из {data.total}. Уточните поиск или роль.
            </div>
          )}
        </div>
      )}
      {editing && <UserModal user={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
