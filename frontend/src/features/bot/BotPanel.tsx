import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CircleCheck,
  Loader2,
  MapPin,
  X,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router";

import { api, ApiRequestError } from "../../api/client";
import { keys, useCategories, useNotifications } from "../../api/hooks";
import type { Created, GeoResult, Me, Notification, PublicStatus } from "../../api/types";
import type { PickedLocation } from "../../components/map/LocationPicker";
import { LogoMark } from "../../components/ui/Brand";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { hatch } from "../../components/ui/PhotoTile";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { dayGroupLabel, extractNumber, formatBytes, formatDateTime, formatTime } from "../../lib/format";
import { cn, useDocumentTitle, useIsMobile } from "../../lib/hooks";
import { compressImage } from "../../lib/image";
import type { StatusCode } from "../../lib/status";
import { useAuth } from "../auth/AuthProvider";
import {
  botReducer,
  clearDraft,
  initialState,
  loadDraft,
  MAX_PHOTOS,
  saveDraft,
  type BotState,
  type DraftLocation,
} from "./botReducer";
import { deletePhotos, getPhoto, putPhoto } from "./photoStore";

const LocationPicker = lazy(() => import("../../components/map/LocationPicker"));
const MiniMap = lazy(() => import("../../components/map/MiniMap"));

// --- Пузыри ---------------------------------------------------------------------------------

function BotBubble({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "max-w-[88%] self-start rounded-[16px] rounded-tl-[6px] border border-border bg-surface px-3.5 py-3 text-[15px] text-ink",
        className,
      )}
    >
      {children}
    </div>
  );
}

function UserBubble({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "max-w-[80%] self-end rounded-[16px] rounded-tr-[6px] bg-primary px-3.5 py-2.5 text-[15px] font-medium text-white",
        className,
      )}
    >
      {children}
    </div>
  );
}

function PhotoBubble({
  userId,
  id,
  size,
  onRemove,
}: {
  userId: string;
  id: string;
  size: number;
  onRemove?: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let created: string | null = null;
    void getPhoto(userId, id).then((blob) => {
      if (!blob || cancelled) return;
      created = URL.createObjectURL(blob);
      setUrl(created);
    });
    return () => {
      // Фото пришло уже после размонтирования — адрес иначе останется в памяти навсегда
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [userId, id]);
  return (
    <div
      className={cn(
        "relative h-[120px] w-[160px] self-end overflow-hidden rounded-[16px] rounded-tr-[6px]",
        hatch,
      )}
    >
      {url && <img src={url} alt="Фото проблемы" className="h-full w-full object-cover" />}
      <span className="absolute bottom-2 right-2 rounded-chip bg-ink/75 px-2 py-0.5 text-[12px] font-medium text-white">
        Фото · {formatBytes(size)}
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Убрать фото"
          className="absolute right-1.5 top-1.5 rounded-full bg-ink/70 p-1 text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function SummaryCard({ state, sentAt }: { state: BotState; sentAt?: string }) {
  const rows: [string, string][] = [
    ["Категория", state.category?.name ?? "—"],
    [
      "Фото",
      `${state.photos.length} ${state.photos.length === 1 ? "снимок" : state.photos.length < 5 ? "снимка" : "снимков"}`,
    ],
    ["Место", [state.location?.address, state.location?.note].filter(Boolean).join(" · ") || "—"],
    ["Комментарий", state.comment ?? "—"],
  ];
  return (
    <div className="w-full max-w-[88%] self-start rounded-[16px] border border-border bg-surface px-3.5 py-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[16px] font-bold text-ink">Ваша заявка</span>
        {sentAt && (
          <span className="text-[13px] font-semibold text-primary">отправлена в {formatTime(sentAt)}</span>
        )}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[14px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function StatusMessage({ n }: { n: Notification }) {
  return (
    <div className="w-full max-w-[88%] self-start rounded-[16px] border border-border bg-surface px-3.5 py-3">
      <div className="flex items-center justify-between gap-2 text-[13px] text-muted">
        <span>Заявка № {n.request_number}</span>
        <span>{formatTime(n.created_at)}</span>
      </div>
      {n.status && (
        <StatusBadge
          status={n.status as StatusCode}
          verified={n.status === "NEW"}
          size="sm"
          className="mt-1.5"
        />
      )}
      <div className="mt-1.5 text-[15px] text-ink">{n.body}</div>
    </div>
  );
}

interface ChatEntry {
  id: number;
  from: "bot" | "user";
  node: ReactNode;
}

// --- Панель ---------------------------------------------------------------------------------

export function BotPanel({ onClose }: { onClose: () => void }) {
  useDocumentTitle("Сообщить о проблеме");
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const hasConsent = Boolean(user?.pd_consent_at);
  // Черновик и фото привязаны к пользователю: другой житель в этой вкладке их не увидит
  const userId = user?.id ?? "anonymous";
  const [state, dispatch] = useReducer(
    botReducer,
    hasConsent,
    (c) => loadDraft(userId, c) ?? initialState(c),
  );
  const { data: categories } = useCategories();
  const { data: notifications } = useNotifications(state.step === "done");
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [extra, setExtra] = useState<ChatEntry[]>([]);
  const [picking, setPicking] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const draftRevision = useRef(0);

  useEffect(() => {
    if (state.step === "consent" || (state.step === "category" && !state.category)) clearDraft(userId);
    else saveDraft(userId, state);
  }, [userId, state]);
  useEffect(() => dispatch({ type: "init", hasConsent }), [hasConsent]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [state.step, state.photos.length, state.geo, extra.length, notifications?.items.length]);

  // Геопозиция: определяем автоматически, при отказе просим указать точку на карте
  useEffect(() => {
    if (state.step !== "location" || state.geo !== "idle") return;
    if (!("geolocation" in navigator)) {
      dispatch({ type: "geoDenied" });
      return;
    }
    const revision = draftRevision.current;
    dispatch({ type: "locating" });
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords;
        const geo = await api<GeoResult>("/geo/reverse", {
          query: { lat: lat.toFixed(6), lon: lon.toFixed(6) },
        }).catch(() => null);
        if (revision !== draftRevision.current) return;
        dispatch({
          type: "located",
          location: {
            lat,
            lon,
            address: geo?.label ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
            note: "",
            source: "gps",
            inCity: geo?.in_city ?? true,
            approximate: geo?.approximate ?? true,
          },
        });
      },
      () => {
        if (revision === draftRevision.current) dispatch({ type: "geoDenied" });
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
  }, [state.step, state.geo]);

  const consent = useMutation({
    mutationFn: () => api<Me>("/auth/me", { method: "PATCH", body: { pd_consent: true } }),
    onSuccess: (me) => {
      setUser(me);
      dispatch({ type: "consent" });
    },
  });

  const submit = useMutation({
    mutationFn: async (s: BotState) => {
      const form = new FormData();
      if (s.submissionId) form.set("submission_id", s.submissionId);
      form.set("category_id", s.category?.id ?? "");
      form.set("lat", String(s.location?.lat));
      form.set("lon", String(s.location?.lon));
      form.set("address", s.location?.address ?? "");
      if (s.location?.note) form.set("address_note", s.location.note);
      if (s.comment) form.set("comment", s.comment);
      form.set("location_source", s.location?.source ?? "map");
      form.set("pd_consent", "true");
      for (const p of s.photos) {
        const blob = await getPhoto(userId, p.id);
        if (!blob) throw new Error("Фото не сохранилось после перезагрузки страницы. Приложите его ещё раз");
        form.append("photos", blob, p.name.replace(/\.[^.]+$/, "") + ".jpg");
      }
      return api<Created>("/requests", { form });
    },
    onSuccess: (created, s) => {
      dispatch({ type: "submitted", number: created.number });
      void deletePhotos(
        userId,
        s.photos.map((p) => p.id),
      );
      void queryClient.invalidateQueries({ queryKey: ["my"] });
      void queryClient.invalidateQueries({ queryKey: keys.notifications });
    },
    onError: (e) => {
      const message =
        e instanceof ApiRequestError || e instanceof Error ? e.message : "Не удалось отправить заявку";
      dispatch({ type: "failed", error: message });
      if (e instanceof Error && e.message.startsWith("Фото не сохранилось")) {
        for (const p of state.photos) dispatch({ type: "removePhoto", id: p.id });
      }
    },
  });

  const addFiles = async (files: FileList | null) => {
    if (!files?.length || photoBusy || state.photos.length >= MAX_PHOTOS) return;
    setPhotoBusy(true);
    const added: BotState["photos"] = [];
    try {
      for (const file of Array.from(files).slice(0, MAX_PHOTOS - state.photos.length)) {
        const blob = await compressImage(file);
        const words = crypto.getRandomValues(new Uint32Array(4));
        const id = Array.from(words, (n) => n.toString(16).padStart(8, "0")).join("");
        await putPhoto(userId, id, blob);
        added.push({ id, name: file.name || "photo.jpg", size: blob.size });
      }
      dispatch({ type: "addPhotos", photos: added });
    } catch (e) {
      await deletePhotos(userId, added.map((photo) => photo.id));
      dispatch({ type: "failed", error: e instanceof Error ? e.message : "Не удалось прочитать фото" });
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const pushEntry = useCallback((from: ChatEntry["from"], node: ReactNode) => {
    setExtra((prev) => [...prev, { id: Date.now() + Math.random(), from, node }]);
  }, []);

  const lookup = async (number: string) => {
    const revision = draftRevision.current;
    pushEntry("user", number);
    try {
      const s = await api<PublicStatus>(`/public/requests/${encodeURIComponent(number)}/status`);
      if (revision !== draftRevision.current) return;
      pushEntry(
        "bot",
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-muted">
            Заявка № {s.number} · {s.category}
          </span>
          <StatusBadge
            status={s.status as StatusCode}
            verified={s.verified}
            size="sm"
            className="self-start"
          />
          <span className="text-[14px] text-ink-2">Статус с {formatDateTime(s.status_since)}</span>
        </div>,
      );
    } catch (e) {
      if (revision === draftRevision.current) pushEntry("bot", e instanceof Error ? e.message : "Не удалось узнать статус");
    }
  };

  const onSend = () => {
    const value = text.trim();
    if (!value) return;
    setText("");
    if (state.step === "comment") {
      dispatch({ type: "comment", text: value });
      return;
    }
    const number = extractNumber(value);
    if (number) {
      void lookup(number);
      return;
    }
    pushEntry("user", value);
    pushEntry(
      "bot",
      "Я принимаю заявки о дорогах и уборке снега и подсказываю статус по номеру. Напишите номер вида 2026-0147 или начните новую заявку.",
    );
  };

  const reset = () => {
    ++draftRevision.current;
    setText("");
    setPicking(false);
    void deletePhotos(
      userId,
      state.photos.map((p) => p.id),
    );
    clearDraft(userId);
    setExtra([]);
    dispatch({ type: "reset", hasConsent: Boolean(user?.pd_consent_at) });
  };

  const resultNumber = state.result?.number;
  const statusFeed = useMemo(() => {
    const items = (notifications?.items ?? [])
      .filter(
        (n) =>
          n.kind === "status_changed" &&
          !n.title.startsWith("Заявка принята") &&
          n.request_number === resultNumber,
      )
      .slice()
      .reverse();
    const groups: { label: string; items: Notification[] }[] = [];
    for (const n of items) {
      const label = dayGroupLabel(n.created_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(n);
      else groups.push({ label, items: [n] });
    }
    return groups;
  }, [notifications, resultNumber]);

  useEffect(() => {
    if (state.step === "done" && notifications?.unread) {
      void api("/notifications/read", { body: { all: true } }).then(() =>
        queryClient.invalidateQueries({ queryKey: keys.notifications }),
      );
    }
  }, [state.step, notifications?.unread, queryClient]);

  const s = state;
  const reached = (step: BotState["step"]) => {
    const order = ["consent", "category", "photo", "location", "comment", "summary", "sending", "done"];
    return order.indexOf(s.step) >= order.indexOf(step);
  };
  const editable = s.step !== "sending" && s.step !== "done";
  const placeholder = s.step === "comment" ? "Комментарий, если нужно" : "Номер заявки или вопрос";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-border bg-surface px-3 py-2.5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть чат-бот"
          className="rounded-full p-2 text-ink hover:bg-bg-2"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <LogoMark />
        <div className="flex flex-col leading-tight">
          <span className="text-[17px] font-bold text-ink">Дорожный Контроль</span>
          <span className="text-[12px] font-medium text-success">приём заявок круглосуточно</span>
        </div>
        {editable && (
          <button type="button" className="ml-auto text-sm font-semibold text-primary"
            disabled={photoBusy || consent.isPending || submit.isPending}
            onClick={() => {
              const prompt = s.submissionAttempted
                ? "Ответ отправки мог потеряться. Проверьте личный кабинет. Очистить только черновик? Сохранённая заявка останется."
                : "Отменить создание заявки и удалить данные черновика?";
              if ((s.category || text || s.submissionAttempted) && !window.confirm(prompt)) return;
              reset();
              navigate("/", { replace: true });
            }}>
            {s.submissionAttempted ? "Очистить черновик" : "Отменить создание заявки"}
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3" aria-live="polite">
        {s.consent ? (
          <div className="flex items-center gap-1.5 self-center rounded-chip bg-bg-2 px-3 py-1.5 text-[12px] text-muted">
            <Check className="h-3.5 w-3.5" aria-hidden />
            Согласие на обработку данных дано ·
            <Link to="/privacy" className="font-medium underline">
              Политика
            </Link>
          </div>
        ) : (
          <BotBubble>
            <p>
              Чтобы принять заявку, мне нужно ваше согласие на обработку персональных данных: фото, координаты
              места и контакты из профиля. Они нужны только для работы с заявкой (152-ФЗ).
            </p>
            <Link to="/privacy" className="mt-1 inline-block text-[14px] font-semibold">
              Политика обработки персональных данных
            </Link>
            <Button className="mt-3" onClick={() => consent.mutate()} loading={consent.isPending} block>
              Согласен
            </Button>
          </BotBubble>
        )}

        {reached("category") && s.consent && (
          <>
            <BotBubble>
              <p>Что случилось? Выберите категорию.</p>
              <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="Категория проблемы">
                {(categories ?? []).map((c) => (
                  <Chip
                    key={c.id}
                    tone="solid"
                    selected={s.category?.id === c.id}
                    disabled={!editable}
                    onClick={() => dispatch({ type: "category", id: c.id, name: c.short_name })}
                  >
                    {c.short_name}
                  </Chip>
                ))}
              </div>
            </BotBubble>
            {s.category && <UserBubble>{s.category.name}</UserBubble>}
          </>
        )}

        {reached("photo") && s.category && (
          <>
            <BotBubble>
              Пришлите фото проблемы. Без фото заявку принять нельзя.
              {s.photos.length === 0 && (
                <Button
                  className="mt-3"
                  icon={<Camera className="h-5 w-5" aria-hidden />}
                  onClick={() => fileRef.current?.click()}
                  loading={photoBusy}
                  block
                >
                  Сделать фото
                </Button>
              )}
            </BotBubble>
            {s.photos.map((p) => (
              <PhotoBubble
                key={p.id}
                userId={userId}
                id={p.id}
                size={p.size}
                onRemove={editable && !photoBusy ? () => {
                  dispatch({ type: "removePhoto", id: p.id });
                  void deletePhotos(userId, [p.id]);
                } : undefined}
              />
            ))}
            {editable && s.photos.length > 0 && s.photos.length < MAX_PHOTOS && (
              <button
                type="button"
                className="self-end text-[13px] font-semibold text-primary"
                onClick={() => fileRef.current?.click()}
              >
                + Добавить ещё фото ({s.photos.length} из {MAX_PHOTOS})
              </button>
            )}
          </>
        )}

        {reached("location") && s.photos.length > 0 && (
          <LocationMessage
            state={s}
            editable={editable}
            onConfirm={() => dispatch({ type: "confirmLocation" })}
            onPick={() => setPicking(true)}
          />
        )}

        {reached("comment") && s.locationConfirmed && (
          <>
            <BotBubble>
              Добавьте комментарий, если нужно: что именно мешает, как найти место.
              {s.step === "comment" && (
                <div className="mt-3 flex gap-2">
                  <Button variant="secondary" onClick={() => dispatch({ type: "skipComment" })}>
                    Пропустить
                  </Button>
                </div>
              )}
            </BotBubble>
            {s.commentDone && <UserBubble>{s.comment ?? "Без комментария"}</UserBubble>}
          </>
        )}

        {(s.step === "summary" || s.step === "sending") && (
          <>
            <SummaryCard state={s} />
            <Button
              size="lg"
              className="self-stretch"
              loading={submit.isPending}
              disabled={photoBusy}
              onClick={() => {
                dispatch({ type: "submit" });
                submit.mutate(s);
              }}
            >
              Отправить заявку
            </Button>
          </>
        )}

        {s.error && (
          <div
            role="alert"
            className="flex items-start gap-2 self-start rounded-[12px] bg-danger-tint px-3 py-2 text-[14px] text-danger"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
            {s.error}
          </div>
        )}

        {s.step === "done" && s.result && (
          <>
            <SummaryCard state={s} sentAt={s.result.at} />
            <div className="w-full max-w-[88%] self-start rounded-[16px] border border-border bg-surface px-3.5 py-3">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-success">
                <CircleCheck className="h-5 w-5" aria-hidden />
                Заявка принята
              </div>
              <div className="mt-1 text-[24px] font-bold text-ink" data-testid="request-number">
                № {s.result.number}
              </div>
              <p className="mt-1 text-[15px] text-ink-2">
                Статус «Новая». По номеру можно узнать статус, а я напишу, когда он изменится.
              </p>
              <Link
                to={`/cabinet/${s.result.number}`}
                className="mt-2 inline-flex items-center gap-1 text-[15px] font-semibold"
              >
                Открыть в личном кабинете <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
            {!user?.notify_in_bot && (
              <p className="self-center text-center text-[13px] text-muted">
                Сообщения о смене статуса выключены в личном кабинете.
              </p>
            )}
            {statusFeed.map((group) => (
              <div key={group.label} className="flex flex-col gap-3">
                <div className="self-center text-[13px] text-muted">{group.label}</div>
                {group.items.map((n) => (
                  <StatusMessage key={n.id} n={n} />
                ))}
              </div>
            ))}
          </>
        )}

        {extra.map((e) =>
          e.from === "user" ? (
            <UserBubble key={e.id}>{e.node}</UserBubble>
          ) : (
            <BotBubble key={e.id}>{e.node}</BotBubble>
          ),
        )}
        <div ref={endRef} />
      </div>

      {s.step === "done" && (
        <div className="flex flex-wrap gap-2 px-3.5 pb-2">
          <Button
            variant="outline"
            className="rounded-chip"
            onClick={() => {
              pushEntry("bot", "Напишите номер заявки, например 2026-0147.");
            }}
          >
            Узнать статус по номеру
          </Button>
          <Button variant="outline" className="rounded-chip" onClick={reset}>
            Новая заявка
          </Button>
        </div>
      )}

      <form
        className="flex items-center gap-2 border-t border-border bg-surface px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <button
          type="button"
          aria-label="Приложить фото"
          disabled={!editable || !s.category || s.photos.length >= MAX_PHOTOS || photoBusy}
          onClick={() => fileRef.current?.click()}
          className="flex h-11 w-11 flex-none items-center justify-center rounded-[12px] border border-border-strong text-ink disabled:opacity-40"
        >
          {photoBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
        </button>
        <input
          type="file"
          ref={fileRef}
          accept="image/*"
          {...(mobile ? { capture: "environment" as const } : {})}
          multiple={!mobile}
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => void addFiles(e.target.files)}
          data-testid="bot-photo-input"
        />
        <label className="sr-only" htmlFor="bot-input">
          {placeholder}
        </label>
        <input
          id="bot-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          placeholder={placeholder}
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-[12px] border border-border-strong bg-[#F9FAFC] px-3 text-[15px] text-ink placeholder:text-muted-2"
        />
        <button
          type="submit"
          aria-label="Отправить"
          className="flex h-11 w-11 flex-none items-center justify-center rounded-[12px] bg-primary text-white hover:bg-primary-hover"
        >
          <ArrowRight className="h-5 w-5" />
        </button>
      </form>

      {picking && (
        <Suspense fallback={null}>
          <LocationPicker
            initial={s.location as PickedLocation | null}
            onCancel={() => setPicking(false)}
            onDone={(loc: DraftLocation) => {
              setPicking(false);
              dispatch({ type: "setLocation", location: loc });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function LocationMessage({
  state: s,
  editable,
  onConfirm,
  onPick,
}: {
  state: BotState;
  editable: boolean;
  onConfirm: () => void;
  onPick: () => void;
}) {
  if (s.geo === "locating" && !s.location) {
    return (
      <BotBubble className="flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-muted" aria-hidden /> Определяю место по геопозиции…
      </BotBubble>
    );
  }
  if (!s.location) {
    return (
      <BotBubble>
        Не удалось определить геопозицию. Укажите место на карте — без координат заявку принять нельзя.
        <Button className="mt-3" icon={<MapPin className="h-5 w-5" aria-hidden />} onClick={onPick} block>
          Указать на карте
        </Button>
      </BotBubble>
    );
  }
  const loc = s.location;
  const intro = loc.source === "gps" ? "Место определено по геопозиции:" : "Место на карте:";
  return (
    <>
      <BotBubble className="w-full">
        <p>{intro}</p>
        <Suspense fallback={<div className={cn("mt-2.5 h-[110px] rounded-[10px]", hatch)} />}>
          <MiniMap lat={loc.lat} lon={loc.lon} className="mt-2.5 h-[120px] rounded-[10px]" />
        </Suspense>
        <p className="mt-2.5 font-bold">{loc.address}</p>
        {loc.approximate && <p>Адрес приблизительный. Подтвердите улицу или уточните адрес на карте.</p>}
        {loc.note && <p className="text-[14px] text-ink-2">{loc.note}</p>}
        {!loc.inCity && (
          <p className="mt-2 flex items-start gap-1.5 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
            Точка за пределами Костромы. Отправить можно, но менеджер может отклонить заявку.
          </p>
        )}
        {editable && !s.locationConfirmed && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button onClick={onConfirm}>Всё верно</Button>
            <Button variant="secondary" onClick={onPick} className="whitespace-normal">
              Уточнить на карте
            </Button>
          </div>
        )}
        {editable && s.locationConfirmed && (
          <button type="button" onClick={onPick} className="mt-2 text-[13px] font-semibold text-primary">
            Изменить место
          </button>
        )}
      </BotBubble>
      {s.locationConfirmed && (
        <UserBubble>{loc.source === "gps" ? "Всё верно" : "Место указано на карте"}</UserBubble>
      )}
    </>
  );
}
