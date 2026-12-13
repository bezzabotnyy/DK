import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api } from "../../api/client";
import { keys, useCategories, useContractors, useStreetAssignments, useStreets } from "../../api/hooks";
import type { Contractor } from "../../api/types";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { EmptyState, SkeletonList, useToast } from "../../components/ui/Feedback";
import { Field, Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { plural } from "../../lib/format";
import { useDocumentTitle } from "../../lib/hooks";
import { useAuth } from "../auth/AuthProvider";

function ContractorModal({ contractor, onClose }: { contractor: Contractor | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(contractor?.name ?? "");
  const [email, setEmail] = useState(contractor?.email ?? "");
  const [phone, setPhone] = useState(contractor?.phone ?? "");
  const [active, setActive] = useState(contractor?.is_active ?? true);
  const save = useMutation({
    mutationFn: () =>
      contractor
        ? api(`/arm/contractors/${contractor.id}`, {
            method: "PATCH",
            body: { name, email: email || null, phone: phone || null, is_active: active },
          })
        : api("/arm/contractors", {
            body: { name, email: email || null, phone: phone || null, is_active: active },
          }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.contractors });
      toast.success(contractor ? "Организация сохранена" : "Организация добавлена");
      onClose();
    },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal
      title={contractor ? "Организация-исполнитель" : "Новая организация"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!name.trim()}>
            Сохранить
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Название">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ООО «…»" />
        </Field>
        <Field label="E-mail для уведомлений о назначениях">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Телефон">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-[15px]">
          <input
            type="checkbox"
            className="h-[18px] w-[18px] accent-primary"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          Активна (можно назначать заявки)
        </label>
      </div>
    </Modal>
  );
}

export default function ContractorsPage() {
  useDocumentTitle("Исполнители и улицы");
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: contractors, isLoading } = useContractors();
  const { data: assignments, isLoading: loadingAssignments } = useStreetAssignments();
  const { data: streets } = useStreets();
  const { data: categories } = useCategories();
  const [editing, setEditing] = useState<Contractor | null | "new">(null);
  const [draft, setDraft] = useState({
    street_id: "",
    category_id: "",
    contractor_id: "",
    auto_assign: false,
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: keys.assignments });
  const create = useMutation({
    mutationFn: () =>
      api("/arm/street-assignments", { body: { ...draft, category_id: draft.category_id || null } }),
    onSuccess: () => {
      invalidate();
      setDraft({ street_id: "", category_id: "", contractor_id: "", auto_assign: false });
      toast.success("Закрепление добавлено");
    },
    onError: (e) => toast.error(e),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/arm/street-assignments/${id}`, { method: "PATCH", body }),
    onSuccess: invalidate,
    onError: (e) => toast.error(e),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/arm/street-assignments/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.success("Закрепление удалено");
    },
    onError: (e) => toast.error(e),
  });

  const active = (contractors?.items ?? []).filter((c) => c.is_active);
  // Закрепление может указывать на отключённую организацию: её нельзя терять из списка,
  // иначе select молча покажет другого исполнителя.
  const activeOptions = active.map((c) => ({ id: c.id, name: c.name, active: true }));
  const optionsFor = (current: { id: string; name: string }) =>
    activeOptions.some((c) => c.id === current.id)
      ? activeOptions
      : [...activeOptions, { id: current.id, name: `${current.name} · отключена`, active: false }];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-bold text-ink">Исполнители и улицы</h1>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[19px] font-semibold text-ink">Организации-исполнители</h2>
          {isAdmin && (
            <Button
              size="sm"
              icon={<Plus className="h-4 w-4" aria-hidden />}
              onClick={() => setEditing("new")}
            >
              Добавить
            </Button>
          )}
        </div>
        {isLoading ? (
          <SkeletonList rows={2} />
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {(contractors?.items ?? []).map((c) => (
              <Card key={c.id} className="flex flex-col gap-1 p-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[17px] font-bold text-ink">{c.name}</span>
                  {!c.is_active && (
                    <span className="rounded-chip bg-bg-2 px-2 py-0.5 text-[12px] text-muted">неактивна</span>
                  )}
                </div>
                <span className="text-[15px] text-ink">
                  Сейчас в работе: <b>{c.load}</b> {plural(c.load, ["заявка", "заявки", "заявок"])}
                </span>
                <span className="text-[13px] text-muted">
                  {c.executors} {plural(c.executors, ["исполнитель", "исполнителя", "исполнителей"])} ·{" "}
                  {c.email ?? "e-mail не указан"}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    className="mt-1 self-start text-[14px] font-semibold text-primary"
                    onClick={() => setEditing(c)}
                  >
                    Изменить
                  </button>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[19px] font-semibold text-ink">Закрепление улиц</h2>
        <p className="text-[14px] text-muted">
          Улица × категория → исполнитель. Строка «все категории» действует, если для категории нет отдельного
          закрепления. С «авто» заявка назначается исполнителю сразу после проверки.
        </p>
        <Card className="flex flex-wrap items-end gap-2.5 p-3.5">
          <Field label="Улица" className="min-w-[200px] flex-1">
            <Select
              value={draft.street_id}
              onChange={(e) => setDraft({ ...draft, street_id: e.target.value })}
              className="py-2"
            >
              <option value="">Выберите улицу</option>
              {(streets?.items ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Категория" className="min-w-[180px] flex-1">
            <Select
              value={draft.category_id}
              onChange={(e) => setDraft({ ...draft, category_id: e.target.value })}
              className="py-2"
            >
              <option value="">Все категории</option>
              {(categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Исполнитель" className="min-w-[200px] flex-1">
            <Select
              value={draft.contractor_id}
              onChange={(e) => setDraft({ ...draft, contractor_id: e.target.value })}
              className="py-2"
            >
              <option value="">Выберите организацию</option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 pb-2.5 text-[15px]">
            <input
              type="checkbox"
              className="h-[18px] w-[18px] accent-primary"
              checked={draft.auto_assign}
              onChange={(e) => setDraft({ ...draft, auto_assign: e.target.checked })}
            />
            авто
          </label>
          <Button
            onClick={() => create.mutate()}
            loading={create.isPending}
            disabled={!draft.street_id || !draft.contractor_id}
          >
            Добавить
          </Button>
        </Card>
        {loadingAssignments ? (
          <SkeletonList rows={3} />
        ) : (assignments?.items.length ?? 0) === 0 ? (
          <Card>
            <EmptyState title="Закреплений нет" />
          </Card>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full min-w-[760px] text-left text-[15px]">
              <thead>
                <tr className="border-b border-border text-[12px] font-semibold text-muted">
                  <th className="px-4 py-3">Улица</th>
                  <th className="px-4 py-3">Категория</th>
                  <th className="px-4 py-3">Исполнитель</th>
                  <th className="px-4 py-3">Авто</th>
                  <th className="px-4 py-3">
                    <span className="sr-only">Удалить</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {assignments?.items.map((a) => (
                  <tr key={a.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-2.5 font-semibold text-ink">{a.street.name}</td>
                    <td className="px-4 py-2.5 text-ink-2">{a.category?.name ?? "все категории"}</td>
                    <td className="px-4 py-2.5">
                      <Select
                        aria-label={`Исполнитель для ${a.street.name}`}
                        value={a.contractor.id}
                        onChange={(e) => patch.mutate({ id: a.id, body: { contractor_id: e.target.value } })}
                        className="max-w-[260px] py-1.5"
                      >
                        {optionsFor(a.contractor).map((c) => (
                          <option key={c.id} value={c.id} disabled={!c.active}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Автоназначение: ${a.street.name}, ${a.category?.name ?? "все категории"}`}
                        className="h-[18px] w-[18px] accent-primary"
                        checked={a.auto_assign}
                        onChange={(e) => patch.mutate({ id: a.id, body: { auto_assign: e.target.checked } })}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        aria-label={`Удалить закрепление ${a.street.name}`}
                        className="rounded-[8px] p-2 text-muted hover:bg-danger-tint hover:text-danger"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Удалить закрепление «${a.street.name} · ${a.category?.name ?? "все категории"}»?`,
                            )
                          )
                            remove.mutate(a.id);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editing && (
        <ContractorModal contractor={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
