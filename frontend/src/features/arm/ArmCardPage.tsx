import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, EyeOff, Pencil } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Link, useLocation, useParams } from "react-router";

import { api } from "../../api/client";
import { keys, useArmRequest, useCategories, useContractors } from "../../api/hooks";
import type { ArmDetail } from "../../api/types";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { ErrorState, Skeleton, useToast } from "../../components/ui/Feedback";
import { Input, Textarea } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { hatch, PhotoPlaceholder, PhotoTile } from "../../components/ui/PhotoTile";
import { Select } from "../../components/ui/Select";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { daysAgo, formatDateTime, formatDayMonthTime, formatTime, plural } from "../../lib/format";
import { cn, useDocumentTitle } from "../../lib/hooks";
import { REJECT_REASONS, type StatusCode } from "../../lib/status";
import { NearbyFleet } from "./fleet";

const MiniMap = lazy(() => import("../../components/map/MiniMap"));

function receivedText(d: ArmDetail): string {
  const ago = daysAgo(d.created_at);
  const when =
    ago === 0
      ? `сегодня в ${formatTime(d.created_at)}`
      : ago === 1
        ? `вчера в ${formatTime(d.created_at)}`
        : formatDateTime(d.created_at);
  return `№ ${d.number} · поступила ${when} через чат-бот`;
}

function loadText(n: number) {
  return `сейчас в работе ${n} ${plural(n, ["заявка", "заявки", "заявок"])}`;
}

function useArmAction(number: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ path, body, method }: { path: string; body?: unknown; method?: string }) =>
      api<ArmDetail>(`/arm/requests/${number}${path}`, { body: body ?? {}, method }),
    onSuccess: (detail) => {
      queryClient.setQueryData(keys.armOne(number), detail);
      void queryClient.invalidateQueries({ queryKey: ["arm", "list"] });
      void queryClient.invalidateQueries({ queryKey: keys.armBadge });
      void queryClient.invalidateQueries({ queryKey: keys.contractors });
    },
    onError: (e) => toast.error(e),
  });
}

function TitleEditor({ d }: { d: ArmDetail }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(d.title);
  const action = useArmAction(d.number);
  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        <h1 className="text-[28px] font-bold leading-tight text-ink">{d.title}</h1>
        <button
          type="button"
          onClick={() => {
            setValue(d.title);
            setEditing(true);
          }}
          aria-label="Изменить название"
          className="rounded-[8px] p-1.5 text-muted hover:bg-bg-2 hover:text-ink"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        action.mutate(
          { path: "", method: "PATCH", body: { title: value } },
          { onSuccess: () => setEditing(false) },
        );
      }}
    >
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={200}
        className="max-w-[480px] text-[18px] font-semibold"
        autoFocus
        aria-label="Название заявки"
      />
      <Button type="submit" size="sm" loading={action.isPending} disabled={!value.trim()}>
        Сохранить
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
        Отмена
      </Button>
    </form>
  );
}

function CategoryRow({ d }: { d: ArmDetail }) {
  const [editing, setEditing] = useState(false);
  const { data: categories } = useCategories();
  const action = useArmAction(d.number);
  const closed = d.status === "DONE" || d.status === "REJECTED";
  if (!editing) {
    return (
      <span>
        {d.category.name}{" "}
        {!closed && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="ml-2 text-[14px] font-semibold text-primary"
          >
            изменить
          </button>
        )}
      </span>
    );
  }
  return (
    <Select
      value={d.category.id}
      autoFocus
      aria-label="Категория"
      className="max-w-[260px] py-1.5"
      disabled={action.isPending}
      onBlur={() => setEditing(false)}
      onChange={(e) =>
        action.mutate(
          { path: "", method: "PATCH", body: { category_id: e.target.value } },
          { onSettled: () => setEditing(false) },
        )
      }
    >
      {(categories ?? []).map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

function ResidentRow({ d }: { d: ArmDetail }) {
  const [phone, setPhone] = useState<string | null>(null);
  const toast = useToast();
  const queryClient = useQueryClient();
  const reveal = useMutation({
    mutationFn: () =>
      api<{ phone: string | null }>(`/arm/requests/${d.number}/reveal-phone`, { method: "POST" }),
    onSuccess: (r) => {
      setPhone(r.phone ?? "не указан");
      void queryClient.invalidateQueries({ queryKey: keys.armOne(d.number) });
    },
    onError: (e) => toast.error(e),
  });
  return (
    <div>
      <div>
        {d.resident.full_name}
        {d.resident.has_phone && ` · ${phone ?? d.resident.phone_masked}`}
      </div>
      {d.resident.has_phone && !phone && (
        <div className="mt-0.5 text-[13px] text-muted">
          Телефон скрыт.{" "}
          <button
            type="button"
            className="font-semibold text-primary"
            onClick={() => reveal.mutate()}
            disabled={reveal.isPending}
          >
            Показать
          </button>
          : просмотр запишется в журнал.
        </div>
      )}
    </div>
  );
}

function VerifyBlock({ d }: { d: ArmDetail }) {
  const action = useArmAction(d.number);
  const [reason, setReason] = useState("duplicate");
  const [confirm, setConfirm] = useState(false);
  const [comment, setComment] = useState("");
  const canVerify = d.allowed_actions.includes("verify");
  const canReject = d.allowed_actions.includes("reject");
  const reasonLabel = REJECT_REASONS.find((r) => r.value === reason)?.label;

  let summary: React.ReactNode = null;
  if (d.status === "REJECTED") {
    summary = (
      <p className="text-[15px] text-danger">
        Отклонена · {formatTime(d.rejected_at)} · {d.reject_reason_label}
        {d.reject_comment ? `: ${d.reject_comment}` : ""}
      </p>
    );
  } else if (d.verified) {
    summary = (
      <p className="flex items-center gap-1.5 text-[15px] text-ink-2">
        <Check className="h-4 w-4 text-success" aria-hidden />
        Проверена · {formatTime(d.verified_at)} · {d.verified_by_name ?? "—"}
      </p>
    );
  }

  return (
    <Card className="p-5">
      <h2 className="text-[18px] font-semibold text-ink">1. Проверка</h2>
      {summary && <div className="mt-2">{summary}</div>}
      {canVerify && (
        <>
          <p className="mt-2 text-[15px] text-ink-2">
            {d.photos_before.length ? "Фото и место есть." : "Фото нет."} После подтверждения заявка появится
            на публичной карте.
            {!d.in_city && <span className="text-danger"> Точка за пределами города.</span>}
          </p>
          <Button
            size="lg"
            block
            className="mt-3"
            loading={action.isPending && !confirm}
            onClick={() => action.mutate({ path: "/verify" })}
          >
            Подтвердить и показать на карте
          </Button>
        </>
      )}
      {canReject && (
        <div className={cn("flex items-end gap-2", canVerify ? "mt-4" : "mt-3")}>
          <label className="flex flex-1 flex-col gap-1.5 text-[13px] font-medium text-muted">
            Причина отклонения
            <Select value={reason} onChange={(e) => setReason(e.target.value)} className="py-2">
              {REJECT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </label>
          <Button variant="dangerOutline" onClick={() => setConfirm(true)}>
            Отклонить
          </Button>
        </div>
      )}
      {confirm && (
        <Modal
          title={`Отклонить заявку № ${d.number}?`}
          onClose={() => setConfirm(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(false)}>
                Отмена
              </Button>
              <Button
                variant="danger"
                loading={action.isPending}
                disabled={reason === "other" && !comment.trim()}
                onClick={() =>
                  action.mutate(
                    { path: "/reject", body: { reason, comment: comment.trim() || null } },
                    { onSuccess: () => setConfirm(false) },
                  )
                }
              >
                Отклонить
              </Button>
            </>
          }
        >
          <p className="text-[15px] text-ink-2">
            Причина: <b className="text-ink">{reasonLabel}</b>. Заявка не появится на публичной карте, житель
            получит сообщение с причиной. Отменить отклонение нельзя.
          </p>
          <label className="mt-3 flex flex-col gap-1.5 text-[13px] font-medium text-muted">
            Комментарий {reason === "other" ? "(обязательно)" : "(необязательно)"}
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
          </label>
        </Modal>
      )}
    </Card>
  );
}

function AssignBlock({ d }: { d: ArmDetail }) {
  const action = useArmAction(d.number);
  const { data: contractors } = useContractors();
  const active = (contractors?.items ?? []).filter((c) => c.is_active);
  const [choice, setChoice] = useState("");
  const canAssign = d.allowed_actions.includes("assign");
  const canReassign = d.allowed_actions.includes("reassign");
  const isNew = d.status === "NEW";
  const others = active.filter((c) => c.id !== d.contractor?.id);
  const picked = choice || "";

  return (
    <Card className="p-5">
      <h2 className="text-[18px] font-semibold text-ink">2. Исполнитель</h2>
      {d.contractor && (
        <div className="mt-3 rounded-[12px] border border-border bg-bg p-3.5">
          <div className="text-[12px] font-semibold uppercase tracking-wide text-muted">
            Назначен {formatDayMonthTime(d.assigned_at)}
          </div>
          <div className="mt-0.5 text-[17px] font-bold text-ink">{d.contractor.name}</div>
          <div className="text-[13px] text-ink-2">{loadText(d.contractor.load)}</div>
          {d.unseen_by_executor && (
            <div className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-danger">
              <EyeOff className="h-4 w-4" aria-hidden /> Исполнитель не открыл заявку — можно переназначить
            </div>
          )}
          {d.executor_seen_at && (
            <div className="mt-1 text-[13px] text-muted">
              Открыта исполнителем {formatDayMonthTime(d.executor_seen_at)}
            </div>
          )}
        </div>
      )}
      {isNew && d.suggestion && (
        <div className="mt-3 rounded-[12px] border border-primary-border bg-primary-tint p-3.5">
          <div className="text-[12px] font-semibold uppercase tracking-wide text-primary-strong">
            Предложено по закреплению улиц
          </div>
          <div className="mt-0.5 text-[17px] font-bold text-ink">{d.suggestion.contractor.name}</div>
          <div className="text-[13px] text-ink-2">
            {[
              d.suggestion.street_name,
              d.suggestion.by_category ? d.suggestion.category_name.toLowerCase() : "все категории",
              loadText(d.suggestion.load),
            ]
              .filter(Boolean)
              .join(" · ")}
            {d.suggestion.auto_assign && " · автоназначение"}
          </div>
        </div>
      )}
      {isNew && !d.suggestion && (
        <p className="mt-2 text-[14px] text-muted">
          Закрепления для этой улицы нет — выберите исполнителя вручную.
        </p>
      )}
      {isNew && d.suggestion && (
        <Button
          variant="outline"
          size="lg"
          block
          className="mt-3"
          disabled={!canAssign}
          loading={action.isPending}
          onClick={() =>
            d.suggestion &&
            action.mutate({ path: "/assign", body: { contractor_id: d.suggestion.contractor.id } })
          }
        >
          Назначить
        </Button>
      )}
      {isNew && !d.verified && (
        <p className="mt-2 text-[13px] text-muted">Назначить можно после проверки заявки.</p>
      )}
      {(canAssign || canReassign) && (
        <NearbyFleet
          lat={d.lat}
          lon={d.lon}
          caption={`Заявка № ${d.number}`}
          selectable={new Set((canReassign ? others : active).map((c) => c.id))}
          currentId={d.contractor?.id}
          picked={picked}
          onPick={setChoice}
        />
      )}
      {(canAssign || canReassign) && (
        <div className="mt-4 flex flex-col gap-1.5">
          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-muted">
            {canReassign ? "Переназначить на" : d.suggestion ? "Или выбрать другого" : "Исполнитель"}
            <Select value={picked} onChange={(e) => setChoice(e.target.value)} className="py-2">
              <option value="">Выберите организацию</option>
              {(canReassign ? others : active).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · в работе {c.load}
                </option>
              ))}
            </Select>
          </label>
          <Button
            variant={canReassign ? "outline" : "primary"}
            disabled={!picked}
            loading={action.isPending}
            onClick={() =>
              action.mutate(
                { path: "/assign", body: { contractor_id: picked } },
                { onSuccess: () => setChoice("") },
              )
            }
          >
            {canReassign ? "Переназначить" : "Назначить выбранного"}
          </Button>
        </div>
      )}
      {!d.contractor && !isNew && <p className="mt-2 text-[14px] text-muted">Исполнитель не назначался.</p>}
    </Card>
  );
}

function History({ d }: { d: ArmDetail }) {
  return (
    <Card className="p-5">
      <h2 className="mb-2 text-[18px] font-semibold text-ink">История</h2>
      <ol className="flex flex-col gap-2">
        {d.events.map((e) => (
          <li key={e.id} className="grid grid-cols-[52px_1fr] gap-2 text-[14px]">
            <time dateTime={e.at} className="text-muted" title={formatDateTime(e.at)}>
              {daysAgo(e.at) === 0 ? formatTime(e.at) : formatDayMonthTime(e.at).split(",")[0]}
            </time>
            <span className="text-ink">
              {e.text} ·{" "}
              <span className="text-muted">
                {e.actor_kind === "system" ? "система" : (e.actor_name ?? "—")}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Дата регистрации жителя: свежий аккаунт помогает распознать спам. */
function registeredText(value: string | null | undefined): React.ReactNode {
  if (!value) return <span className="text-muted">—</span>;
  const ago = daysAgo(value);
  if (ago <= 1) return `${formatDateTime(value)} · новый аккаунт`;
  return `${formatDateTime(value)} · ${ago} ${plural(ago, ["день", "дня", "дней"])} назад`;
}

export default function ArmCardPage() {
  const { number = "" } = useParams();
  const location = useLocation();
  useDocumentTitle(`Заявка № ${number}`);
  const { data: d, error, isLoading, refetch } = useArmRequest(number);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-[420px] w-full" />
      </div>
    );
  }
  if (error || !d) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const before = d.photos_before[0];
  const after = d.photos_after[0];
  const details: [string, React.ReactNode][] = [
    ["Адрес", [d.address, d.address_note].filter(Boolean).join(", ")],
    ["Категория", <CategoryRow key="c" d={d} />],
    ["Комментарий", d.comment ?? <span className="text-muted">—</span>],
    ["Житель", <ResidentRow key="r" d={d} />],
    ["Зарегистрирован", registeredText(d.resident.registered_at)],
  ];

  return (
    <div className="flex flex-col gap-5">
      <Link
        to={{ pathname: "/arm/requests", search: location.search }}
        className="inline-flex items-center gap-1.5 self-start text-[15px] font-semibold no-underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Все заявки
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] text-muted">{receivedText(d)}</div>
          <TitleEditor key={d.title} d={d} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={d.status as StatusCode} context="arm" />
          {d.waiting_label && (
            <span
              className={cn(
                "rounded-chip px-3 py-1 text-[14px] font-semibold",
                d.waiting_overdue ? "bg-danger-tint text-danger" : "bg-bg-2 text-ink-2",
              )}
            >
              Ждёт {d.waiting_label} · норматив {d.assign_norm_minutes} мин
            </span>
          )}
          {d.sla_overdue && d.status !== "NEW" && (
            <span className="rounded-chip bg-danger-tint px-3 py-1 text-[14px] font-semibold text-danger">
              Просрочена (норматив {d.sla_hours} ч)
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <PhotoTile
                thumb={before?.thumb_url}
                full={before?.url}
                alt="Фото «До»"
                label="Фото жителя"
                className="h-[220px] w-full"
              />
              <span className="text-[13px] text-muted">
                «До» · {formatTime(before?.created_at ?? d.created_at)} · снято на месте
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <Suspense fallback={<div className={cn("h-[220px] rounded-[12px]", hatch)} />}>
                <MiniMap lat={d.lat} lon={d.lon} className="h-[220px] rounded-[12px]" />
              </Suspense>
              <span className="text-[13px] text-muted">
                {d.lat.toFixed(4)}, {d.lon.toFixed(4)} · {d.location_source_label}
              </span>
            </div>
          </div>
          {(d.status === "DONE" || d.status === "IN_PROGRESS" || after) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <PhotoTile
                  thumb={before?.thumb_url}
                  full={before?.url}
                  alt="Фото «До»"
                  className="h-[180px] w-full"
                />
                <span className="text-[13px] text-muted">«До»</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {after ? (
                  <PhotoTile
                    thumb={after.thumb_url}
                    full={after.url}
                    alt="Фото «После»"
                    className="h-[180px] w-full"
                  />
                ) : (
                  <PhotoPlaceholder text="Исполнитель ещё не приложил фото «После»" className="h-[180px]" />
                )}
                <span className="text-[13px] text-muted">
                  «После»{after ? ` · ${formatDayMonthTime(after.created_at)}` : ""}
                </span>
              </div>
            </div>
          )}
          <Card className="p-5">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[15px] sm:grid-cols-[150px_1fr]">
              {details.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <VerifyBlock d={d} />
          <AssignBlock d={d} />
          <History d={d} />
        </div>
      </div>
    </div>
  );
}
