import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../../api/client";
import { keys, useAdminCategories, useSettings } from "../../api/hooks";
import type { Category, Settings } from "../../api/types";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { SkeletonList, useToast } from "../../components/ui/Feedback";
import { Field, Input } from "../../components/ui/Input";
import { useDocumentTitle } from "../../lib/hooks";

function SettingsForm({ settings }: { settings: Settings }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  // Не подписываемся на перезапросы: иначе возврат фокуса в окно затирает введённые значения.
  const [form, setForm] = useState(settings);
  const save = useMutation({
    mutationFn: () => api<Settings>("/admin/settings", { method: "PATCH", body: form }),
    onSuccess: (data) => {
      setForm(data);
      queryClient.setQueryData(keys.settings, data);
      toast.success("Настройки сохранены");
    },
    onError: (e) => toast.error(e),
  });
  const num = (key: keyof Omit<Settings, "city_bbox">, label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <Input
        type="number"
        min={0}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
      />
    </Field>
  );
  const bbox = (key: keyof Settings["city_bbox"], label: string) => (
    <Field label={label}>
      <Input
        type="number"
        step="0.0001"
        value={form.city_bbox[key]}
        onChange={(e) =>
          setForm({ ...form, city_bbox: { ...form.city_bbox, [key]: Number(e.target.value) } })
        }
      />
    </Field>
  );
  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="text-[19px] font-semibold text-ink">Нормативы и лимиты</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {num(
          "assign_norm_minutes",
          "Норматив назначения исполнителя, мин",
          "От поступления заявки до назначения. Выше — «Ждёт» краснеет",
        )}
        {num(
          "executor_seen_timeout_minutes",
          "«Не открыта исполнителем» через, мин",
          "Сколько ждать, пока исполнитель откроет назначенную заявку",
        )}
        {num(
          "max_requests_per_day",
          "Лимит заявок одного жителя в сутки",
          "Защита от спама; при превышении — отказ с ошибкой 429",
        )}
        {num(
          "done_visible_days",
          "Выполненная видна на карте, дней",
          "Сколько дней выполненная заявка остаётся на публичной карте",
        )}
      </div>
      <h3 className="mt-2 text-[16px] font-semibold text-ink">
        Рамка города (для поиска адресов и проверки координат)
      </h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {bbox("south", "Юг (широта)")}
        {bbox("west", "Запад (долгота)")}
        {bbox("north", "Север (широта)")}
        {bbox("east", "Восток (долгота)")}
      </div>
      <Button className="self-start" onClick={() => save.mutate()} loading={save.isPending}>
        Сохранить настройки
      </Button>
    </Card>
  );
}

function CategoryRow({ c }: { c: Category }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState(c);
  const dirty = JSON.stringify(form) !== JSON.stringify(c);
  const save = useMutation({
    mutationFn: () =>
      api(`/admin/categories/${c.id}`, {
        method: "PATCH",
        body: {
          name: form.name,
          short_name: form.short_name,
          default_title: form.default_title,
          sla_hours: form.sla_hours,
          sort: form.sort,
          is_active: form.is_active,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.adminCategories });
      void queryClient.invalidateQueries({ queryKey: keys.categories });
      toast.success(`Категория «${form.name}» сохранена`);
    },
    onError: (e) => toast.error(e),
  });
  const cell = "px-2 py-2";
  return (
    <tr className="border-b border-border last:border-0">
      <td className={`${cell} pl-4 text-muted`}>{c.code}</td>
      <td className={cell}>
        <Input
          aria-label="Название"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="py-1.5"
        />
      </td>
      <td className={cell}>
        <Input
          aria-label="Короткое название"
          value={form.short_name}
          onChange={(e) => setForm({ ...form, short_name: e.target.value })}
          className="py-1.5"
        />
      </td>
      <td className={cell}>
        <Input
          aria-label="Название заявки по умолчанию"
          value={form.default_title}
          onChange={(e) => setForm({ ...form, default_title: e.target.value })}
          className="py-1.5"
        />
      </td>
      <td className={cell}>
        <Input
          aria-label="Норматив, ч"
          type="number"
          min={1}
          value={form.sla_hours}
          onChange={(e) => setForm({ ...form, sla_hours: Number(e.target.value) })}
          className="w-20 py-1.5"
        />
      </td>
      <td className={`${cell} text-center`}>
        <input
          type="checkbox"
          aria-label="Активна"
          className="h-[18px] w-[18px] accent-primary"
          checked={form.is_active}
          onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
        />
      </td>
      <td className={`${cell} pr-4 text-right`}>
        <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
          Сохранить
        </Button>
      </td>
    </tr>
  );
}

function NewCategory() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const empty = { code: "", name: "", short_name: "", default_title: "", sla_hours: 24, sort: 100 };
  const [form, setForm] = useState(empty);
  const create = useMutation({
    mutationFn: () => api("/admin/categories", { body: { ...form, is_active: true } }),
    onSuccess: () => {
      setForm(empty);
      void queryClient.invalidateQueries({ queryKey: keys.adminCategories });
      void queryClient.invalidateQueries({ queryKey: keys.categories });
      toast.success("Категория добавлена");
    },
    onError: (e) => toast.error(e),
  });
  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-border p-4">
      <Field label="Код (латиница)" className="w-32">
        <Input
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
          className="py-1.5"
        />
      </Field>
      <Field label="Название" className="min-w-[140px] flex-1">
        <Input
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="py-1.5"
        />
      </Field>
      <Field label="Для чипа" className="min-w-[120px] flex-1">
        <Input
          value={form.short_name}
          onChange={(e) => setForm({ ...form, short_name: e.target.value })}
          className="py-1.5"
        />
      </Field>
      <Field label="Название заявки" className="min-w-[160px] flex-1">
        <Input
          value={form.default_title}
          onChange={(e) => setForm({ ...form, default_title: e.target.value })}
          className="py-1.5"
        />
      </Field>
      <Field label="Норматив, ч" className="w-24">
        <Input
          type="number"
          min={1}
          value={form.sla_hours}
          onChange={(e) => setForm({ ...form, sla_hours: Number(e.target.value) })}
          className="py-1.5"
        />
      </Field>
      <Button
        onClick={() => create.mutate()}
        loading={create.isPending}
        disabled={!form.code || !form.name || !form.short_name || !form.default_title}
      >
        Добавить
      </Button>
    </div>
  );
}

export default function SettingsPage() {
  useDocumentTitle("Настройки");
  const { data: settings } = useSettings();
  const { data: categories, isLoading } = useAdminCategories();
  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-[28px] font-bold text-ink">Настройки</h1>
      {settings ? <SettingsForm settings={settings} /> : <SkeletonList rows={2} />}
      <Card>
        <h2 className="px-5 pb-1 pt-5 text-[19px] font-semibold text-ink">Справочник категорий</h2>
        <p className="px-5 pb-3 text-[14px] text-muted">
          Норматив исполнения — для признака «Просрочена» и отчётов. Категории не удаляются, а отключаются.
        </p>
        {isLoading ? (
          <SkeletonList rows={3} className="p-4" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-[14px]">
              <thead>
                <tr className="border-y border-border text-[12px] font-semibold text-muted">
                  <th className="px-2 py-2 pl-4">Код</th>
                  <th className="px-2 py-2">Название</th>
                  <th className="px-2 py-2">Для чипа бота</th>
                  <th className="px-2 py-2">Название заявки</th>
                  <th className="px-2 py-2">Норматив, ч</th>
                  <th className="px-2 py-2 text-center">Активна</th>
                  <th className="px-2 py-2 pr-4" />
                </tr>
              </thead>
              <tbody>
                {(categories ?? []).map((c) => (
                  <CategoryRow key={`${c.id}-${c.name}-${c.sla_hours}-${c.is_active}`} c={c} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <NewCategory />
      </Card>
    </div>
  );
}
