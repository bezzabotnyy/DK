import { useMutation } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft, Map as MapIcon } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { api } from "../../api/client";
import { useMyRequest, useMyRequests } from "../../api/hooks";
import type { Me, MyRequestDetail, MyRequestItem } from "../../api/types";
import { Avatar } from "../../components/ui/Brand";
import { ButtonLink } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { EmptyState, ErrorState, Skeleton, SkeletonList, useToast } from "../../components/ui/Feedback";
import { Checkbox } from "../../components/ui/Input";
import { PhotoPlaceholder, PhotoTile, ThumbIcon } from "../../components/ui/PhotoTile";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { Tabs } from "../../components/ui/Tabs";
import { Timeline } from "../../components/ui/Timeline";
import { formatDate, formatDateAt, formatDayMonth, formatDayMonthTime, plural } from "../../lib/format";
import { cn, useDocumentTitle, useIsMobile } from "../../lib/hooks";
import { buildProgress } from "../../lib/progress";
import type { StatusCode } from "../../lib/status";
import { useAuth } from "../auth/AuthProvider";

type Filter = "all" | "new" | "in_progress" | "done" | "rejected";

function RequestListItem({
  item,
  active,
  onClick,
  compactDate,
}: {
  item: MyRequestItem;
  active: boolean;
  onClick: () => void;
  compactDate: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active || undefined}
      className={cn(
        "flex w-full gap-3.5 rounded-card border bg-surface p-3.5 text-left transition-colors",
        active ? "border-2 border-primary p-[13px]" : "border-border hover:border-border-3",
      )}
    >
      {item.thumb_url ? (
        <PhotoTile
          thumb={item.thumb_url}
          alt="Фото «До»"
          className="pointer-events-none h-16 w-16 flex-none"
        />
      ) : (
        <ThumbIcon className="h-16 w-16 flex-none" />
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-start justify-between gap-2">
          <span className="text-[13px] text-muted">
            № {item.number} · {compactDate ? formatDayMonth(item.created_at) : formatDate(item.created_at)}
          </span>
          <StatusBadge status={item.status as StatusCode} verified={item.verified} size="sm" />
        </span>
        <span className="truncate text-[16px] font-semibold text-ink">{item.title}</span>
        <span className="truncate text-[14px] text-ink-2">{item.address}</span>
      </span>
    </button>
  );
}

function NotifyToggle() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const mutation = useMutation({
    mutationFn: (value: boolean) => api<Me>("/auth/me", { method: "PATCH", body: { notify_in_bot: value } }),
    onSuccess: (me) => setUser(me),
    onError: (e) => toast.error(e),
  });
  return (
    <Checkbox
      label="Сообщать о смене статуса в чат-боте"
      checked={user?.notify_in_bot ?? true}
      disabled={mutation.isPending}
      onChange={(e) => mutation.mutate(e.target.checked)}
    />
  );
}

function RequestDetail({ r, mobile }: { r: MyRequestDetail; mobile: boolean }) {
  const before = r.photos_before[0];
  const after = r.photos_after[0];
  const steps = buildProgress(
    {
      ...r,
      status: r.status as StatusCode,
      category: r.category,
    },
    { compact: mobile },
  );
  const place = [r.address, r.address_note].filter(Boolean).join(" · ");
  const photoClass = mobile ? "h-[130px]" : "h-[170px]";
  return (
    <div className="flex flex-col gap-4">
      <Card className={cn("flex flex-col", mobile ? "p-4" : "p-6")}>
        <div className="flex items-start justify-between gap-3">
          <span className="text-[14px] text-muted">
            {mobile
              ? `отправлена ${formatDateAt(r.created_at)}`
              : `Заявка № ${r.number} · отправлена ${formatDateAt(r.created_at)}`}
          </span>
          <StatusBadge status={r.status as StatusCode} verified={Boolean(r.verified_at)} />
        </div>
        <h2 className={cn("mt-1 font-bold text-ink", mobile ? "text-[22px]" : "text-[26px]")}>{r.title}</h2>
        <p className="mt-1 text-[15px] text-ink-2">{place}</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <PhotoTile
              thumb={before?.thumb_url}
              full={before?.url}
              alt="Фото «До»"
              label="Фото жителя"
              className={cn("w-full", photoClass)}
            />
            <span className="text-[13px] text-muted">«До» · {formatDayMonthTime(r.created_at)}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {after ? (
              <PhotoTile
                thumb={after.thumb_url}
                full={after.url}
                alt="Фото «После»"
                className={cn("w-full", photoClass)}
              />
            ) : (
              <PhotoPlaceholder
                text={mobile ? "Появится после работ" : "Появится, когда исполнитель закончит работу"}
                className={photoClass}
              />
            )}
            <span className="text-[13px] text-muted">
              «После»{after ? ` · ${formatDayMonthTime(after.created_at)}` : ""}
            </span>
          </div>
        </div>
        {r.comment && <p className="mt-3 text-[14px] text-ink-2">Комментарий: {r.comment}</p>}
        {!mobile && (
          <>
            <h3 className="mb-3 mt-6 text-[18px] font-semibold text-ink">Ход работ</h3>
            <Timeline steps={steps} />
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <NotifyToggle />
              {r.on_public_map && (
                <Link
                  to={`/?focus=${r.number}`}
                  className="inline-flex items-center gap-1 text-[15px] font-semibold"
                >
                  Показать на карте <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              )}
            </div>
          </>
        )}
      </Card>
      {mobile && (
        <>
          <Card className="p-4">
            <h3 className="mb-3 text-[18px] font-semibold text-ink">Ход работ</h3>
            <Timeline steps={steps} />
          </Card>
          <Card className="p-4">
            <NotifyToggle />
          </Card>
          {r.on_public_map && (
            <ButtonLink
              to={`/?focus=${r.number}`}
              variant="secondary"
              size="lg"
              icon={<MapIcon className="h-5 w-5 text-primary" aria-hidden />}
            >
              Показать на карте
            </ButtonLink>
          )}
        </>
      )}
    </div>
  );
}

function DetailLoader({ number, mobile }: { number: string; mobile: boolean }) {
  const { data, error, refetch, isLoading } = useMyRequest(number);
  if (isLoading) return <Skeleton className="h-[480px] w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return null;
  return <RequestDetail r={data} mobile={mobile} />;
}

export default function CabinetPage() {
  const { number } = useParams();
  const navigate = useNavigate();
  const mobile = useIsMobile();
  const { user } = useAuth();
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, isLoading, refetch } = useMyRequests({
    status: filter === "all" ? undefined : filter,
  });
  useDocumentTitle(number ? `Заявка № ${number}` : "Мои заявки");

  // Телефон: отдельный экран карточки
  if (mobile && number) {
    return (
      <div className="flex min-h-[100dvh] flex-col bg-bg">
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-surface px-2 py-3">
          <button
            type="button"
            onClick={() => navigate("/cabinet")}
            aria-label="Назад к списку"
            className="rounded-full p-2 text-ink"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h1 className="text-[18px] font-semibold text-ink">Заявка № {number}</h1>
        </header>
        <div className="p-4">
          <DetailLoader number={number} mobile />
        </div>
      </div>
    );
  }

  const counts = data?.counts;
  const tabs = [
    { value: "all" as const, label: "Все", count: counts?.all },
    { value: "new" as const, label: "Новые", count: counts?.new },
    { value: "in_progress" as const, label: "В работе", count: counts?.in_progress },
    { value: "done" as const, label: "Выполнены", count: counts?.done },
    { value: "rejected" as const, label: "Отклонены", count: counts?.rejected },
  ];
  const items = data?.items ?? [];
  const selected = number ?? items[0]?.number;
  const total = counts?.all ?? 0;

  const list = (
    <div className="flex flex-col gap-3">
      {isLoading && <SkeletonList rows={4} />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {!isLoading && !error && items.length === 0 && (
        <Card>
          <EmptyState
            title={filter === "all" ? "Заявок пока нет" : "В этом разделе заявок нет"}
            text="Заметили яму, гололёд или снежный занос? Сообщите — это займёт минуту."
            action={<ButtonLink to="/report">Сообщить о проблеме</ButtonLink>}
          />
        </Card>
      )}
      {items.map((item) => (
        <RequestListItem
          key={item.number}
          item={item}
          compactDate={mobile}
          active={!mobile && item.number === selected}
          onClick={() => navigate(`/cabinet/${item.number}`)}
        />
      ))}
    </div>
  );

  if (mobile) {
    return (
      <div className="flex flex-col gap-4 px-4 pt-5">
        <div className="flex items-center justify-between">
          <h1 className="text-[26px] font-bold text-ink">
            Мои заявки{" "}
            <span className="text-[15px] font-normal text-muted">
              {total} {plural(total, ["заявка", "заявки", "заявок"])}
            </span>
          </h1>
          {user && <Avatar name={user.full_name} />}
        </div>
        <Tabs items={tabs} value={filter} onChange={setFilter} label="Фильтр по статусу" scroll />
        {list}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-6 px-7 py-6 lg:flex-row lg:items-start">
      <section className="flex w-full flex-col gap-4 lg:w-[420px] lg:flex-none">
        <h1 className="text-[30px] font-bold text-ink">
          Мои заявки{" "}
          <span className="text-[15px] font-normal text-muted">
            {total} {plural(total, ["заявка", "заявки", "заявок"])}
          </span>
        </h1>
        <Tabs items={tabs} value={filter} onChange={setFilter} label="Фильтр по статусу" />
        {list}
      </section>
      <section className="min-w-0 flex-1" aria-label="Карточка заявки">
        {selected ? <DetailLoader number={selected} mobile={false} /> : null}
      </section>
    </div>
  );
}
