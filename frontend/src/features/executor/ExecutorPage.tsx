import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, LogOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";

import { api } from "../../api/client";
import { keys, useExecutorRequest, useExecutorRequests } from "../../api/hooks";
import type { ExecutorItem } from "../../api/types";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { EmptyState, ErrorState, SkeletonList, useToast } from "../../components/ui/Feedback";
import { Textarea } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { PhotoTile } from "../../components/ui/PhotoTile";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { Segmented } from "../../components/ui/Tabs";
import { formatDayMonthTime, formatSince, formatTime } from "../../lib/format";
import { cn, useDocumentTitle, useIsMobile } from "../../lib/hooks";
import { compressImage } from "../../lib/image";
import type { StatusCode } from "../../lib/status";
import { useAuth } from "../auth/AuthProvider";
import { NotificationsBell } from "../portal/NotificationsBell";

type Tab = "assigned" | "in_progress" | "done";

function routeUrl(item: ExecutorItem, mobile: boolean): string {
  if (mobile)
    return `geo:${item.lat},${item.lon}?q=${item.lat},${item.lon}(${encodeURIComponent(item.title)})`;
  return `https://www.openstreetmap.org/directions?to=${item.lat}%2C${item.lon}#map=17/${item.lat}/${item.lon}`;
}

function useExecutorAction(number: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api<ExecutorItem>(`/executor/requests/${number}/${path}`, { body: body ?? {} }),
    onSuccess: (item) => {
      queryClient.setQueryData(keys.executorOne(number), item);
      void queryClient.invalidateQueries({ queryKey: ["executor", "list"] });
    },
    onError: (e) => toast.error(e),
  });
}

function DeclineModal({ item, onClose }: { item: ExecutorItem; onClose: () => void }) {
  const [comment, setComment] = useState("");
  const action = useExecutorAction(item.number);
  const toast = useToast();
  const navigate = useNavigate();
  return (
    <Modal
      title="Не могу выполнить"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button
            variant="danger"
            disabled={!comment.trim()}
            loading={action.isPending}
            onClick={() =>
              action.mutate(
                { path: "decline", body: { comment } },
                {
                  onSuccess: () => {
                    toast.success("Сообщение отправлено менеджеру, заявка снята с вашей организации");
                    onClose();
                    navigate("/executor");
                  },
                },
              )
            }
          >
            Отправить менеджеру
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[15px] text-ink-2">
        Заявка № {item.number} вернётся менеджеру для назначения другого исполнителя. Напишите причину.
      </p>
      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={1000}
        placeholder="Например: нет техники для вывоза снега"
        aria-label="Причина"
      />
    </Modal>
  );
}

function AfterPhotoUpload({ item }: { item: ExecutorItem }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const mobile = useIsMobile();
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const blob = await compressImage(file);
      const form = new FormData();
      form.set("kind", "after");
      form.set("photo", blob, "after.jpg");
      return api(`/executor/requests/${item.number}/photos`, { form });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.executorOne(item.number) });
      void queryClient.invalidateQueries({ queryKey: ["executor", "list"] });
      toast.success("Фото «После» загружено");
    },
    onError: (e) => toast.error(e),
    onSettled: () => {
      if (fileRef.current) fileRef.current.value = "";
    },
  });
  return (
    <>
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={upload.isPending}
        className="flex w-full flex-col items-center gap-1 rounded-[12px] border-2 border-dashed border-primary-border bg-primary-tint/50 px-4 py-4 text-center hover:bg-primary-tint"
      >
        <Camera className={cn("h-6 w-6 text-primary", upload.isPending && "animate-pulse")} aria-hidden />
        <span className="text-[16px] font-semibold text-primary-strong">
          {upload.isPending ? "Загружаю…" : item.photos_after.length ? "Добавить ещё фото" : "Сделать фото"}
        </span>
        <span className="text-[13px] text-ink-2">с того же места, что и фото «До»</span>
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        {...(mobile ? { capture: "environment" as const } : {})}
        className="hidden"
        aria-label="Фото «После»"
        data-testid="after-photo-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload.mutate(file);
        }}
      />
    </>
  );
}

function RequestCard({ item }: { item: ExecutorItem }) {
  const mobile = useIsMobile();
  const action = useExecutorAction(item.number);
  const [declining, setDeclining] = useState(false);
  const before = item.photos_before[0];
  const hasAfter = item.photos_after.length > 0;

  // Отметку «исполнитель открыл заявку» ставит только GET карточки (маршрут /executor/:number).
  // Раньше она ставилась и при показе списка — все назначенные заявки становились «открытыми».

  const since =
    item.status === "IN_PROGRESS"
      ? formatSince(item.started_at)
      : item.status === "DONE"
        ? formatSince(item.done_at)
        : formatSince(item.assigned_at);

  return (
    <>
      <Card className="flex flex-col gap-3 p-4" data-testid={`executor-card-${item.number}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[14px] text-muted">
            № {item.number} · {since}
          </span>
          <StatusBadge status={item.status as StatusCode} />
        </div>
        <h2 className="text-[22px] font-bold leading-tight text-ink">{item.title}</h2>
        <div className="flex items-start justify-between gap-3">
          <span className="text-[16px] text-ink-2">
            {item.address}
            {item.address_note && <span className="block text-[14px] text-muted">{item.address_note}</span>}
          </span>
          <a
            href={routeUrl(item, mobile)}
            target="_blank"
            rel="noreferrer"
            className="flex-none text-[16px] font-semibold"
          >
            Маршрут
          </a>
        </div>
        <div className="flex flex-col gap-1">
          <PhotoTile
            thumb={before?.thumb_url}
            full={before?.url}
            alt="Фото «До» от жителя"
            label="Фото жителя"
            className="h-[150px] w-full"
          />
          <span className="text-[13px] text-muted">«До» · от жителя, {formatTime(item.created_at)}</span>
        </div>
        {item.comment && (
          <p className="rounded-[10px] bg-bg px-3 py-2 text-[14px] text-ink-2">«{item.comment}»</p>
        )}

        {item.status === "ASSIGNED" && (
          <Button size="lg" block loading={action.isPending} onClick={() => action.mutate({ path: "start" })}>
            Взять в работу
          </Button>
        )}

        {item.status === "IN_PROGRESS" && (
          <>
            <h3 className="text-[16px] font-semibold text-ink">Фото «После»</h3>
            {hasAfter && (
              <div className="grid grid-cols-2 gap-2">
                {item.photos_after.map((p) => (
                  <PhotoTile
                    key={p.id}
                    thumb={p.thumb_url}
                    full={p.url}
                    alt="Фото «После»"
                    className="h-[110px] w-full"
                  />
                ))}
              </div>
            )}
            <AfterPhotoUpload item={item} />
            <Button
              size="lg"
              block
              disabled={!hasAfter}
              loading={action.isPending}
              onClick={() => action.mutate({ path: "complete" })}
            >
              Отметить выполненной
            </Button>
            {!hasAfter && (
              <p className="-mt-1 text-center text-[14px] text-muted">Сначала приложите фото «После»</p>
            )}
          </>
        )}

        {item.status === "DONE" && (
          <div className="flex flex-col gap-1">
            {item.photos_after[0] && (
              <PhotoTile
                thumb={item.photos_after[0].thumb_url}
                full={item.photos_after[0].url}
                alt="Фото «После»"
                className="h-[150px] w-full"
              />
            )}
            <span className="text-[13px] text-muted">Выполнена {formatDayMonthTime(item.done_at)}</span>
          </div>
        )}
      </Card>
      {(item.status === "ASSIGNED" || item.status === "IN_PROGRESS") && (
        <Button variant="secondary" size="lg" block onClick={() => setDeclining(true)}>
          Не могу выполнить: написать менеджеру
        </Button>
      )}
      {declining && <DeclineModal item={item} onClose={() => setDeclining(false)} />}
    </>
  );
}

function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <header className="sticky top-0 z-[1000] flex items-center justify-between gap-3 bg-ink px-4 py-3 text-white">
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[18px] font-bold">{user?.contractor?.name ?? "Исполнитель"}</div>
        <div className="text-[13px] text-muted-3">{user?.full_name} · исполнитель</div>
      </div>
      <div className="flex items-center gap-1">
        <span className="hidden items-center gap-1.5 rounded-chip bg-sidebar-active px-3 py-1 text-[13px] sm:flex">
          <span className="h-2 w-2 rounded-full bg-[#3BC57A]" aria-hidden /> на смене
        </span>
        <NotificationsBell dark />
        <button
          type="button"
          aria-label="Выйти"
          onClick={() => void logout().then(() => navigate("/login"))}
          className="rounded-full p-2 text-muted-3 hover:bg-white/10 hover:text-white"
        >
          <LogOut className="h-5 w-5" />
        </button>
      </div>
    </header>
  );
}

function SingleRequest({ number }: { number: string }) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const { data, error, isFetchedAfterMount, refetch } = useExecutorRequest(number);
  // Заявку открыли — сервер уже отметил это в GET, обновляем списки и счётчики
  const seenAt = data?.executor_seen_at;
  useEffect(() => {
    if (!seenAt) return;
    void queryClient.invalidateQueries({ queryKey: ["executor", "list"] });
  }, [seenAt, queryClient]);
  return (
    <div className="flex flex-col gap-3">
      <Link
        to={{ pathname: "/executor", search: location.search }}
        className="inline-flex items-center gap-1.5 self-start text-[15px] font-semibold no-underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Все заявки
      </Link>
      {!isFetchedAfterMount && <SkeletonList rows={2} />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {isFetchedAfterMount && !error && data && <RequestCard item={data} />}
    </div>
  );
}

export default function ExecutorPage() {
  const { number } = useParams();
  useDocumentTitle(number ? `Заявка № ${number}` : "АРМ исполнителя");
  // Вкладка живёт в URL: после открытия карточки «Все заявки» возвращает на ту же вкладку
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: Tab = rawTab === "in_progress" || rawTab === "done" ? rawTab : "assigned";
  const setTab = (next: Tab) =>
    setParams(next === "assigned" ? {} : { tab: next }, { replace: true });
  const { data, error, isLoading, refetch } = useExecutorRequests(tab);
  const counts = data?.counts;
  const empty: Record<Tab, string> = {
    assigned: "Назначенных заявок нет",
    in_progress: "Заявок в работе нет",
    done: "Выполненных заявок пока нет",
  };

  return (
    <div className="min-h-[100dvh] bg-bg">
      <Header />
      <main className="mx-auto flex w-full max-w-[560px] flex-col gap-3 px-4 py-4">
        {number ? (
          <SingleRequest number={number} />
        ) : (
          <>
            <Segmented
              label="Заявки по статусу"
              value={tab}
              onChange={setTab}
              items={[
                { value: "assigned", label: "Назначены", count: counts?.assigned },
                { value: "in_progress", label: "В работе", count: counts?.in_progress },
                { value: "done", label: "Готово", count: counts?.done },
              ]}
            />
            {isLoading && <SkeletonList rows={2} />}
            {error && <ErrorState error={error} onRetry={() => void refetch()} />}
            {data && data.items.length === 0 && (
              <Card>
                <EmptyState
                  title={empty[tab]}
                  text={
                    tab === "assigned"
                      ? "Когда менеджер назначит заявку, она появится здесь и придёт уведомление."
                      : undefined
                  }
                />
              </Card>
            )}
            {data?.items.map((item) => (
              <RequestCard key={item.number} item={item} />
            ))}
          </>
        )}
      </main>
    </div>
  );
}
