/**
 * Сценарий чат-бота (без ИИ): согласие → категория → фото → место → комментарий → сводка → отправка.
 * Состояние сериализуется в sessionStorage (кроме самих фото — они в IndexedDB), чтобы шаги не терялись при перезагрузке.
 */

export const MAX_PHOTOS = 5;

export type BotStep =
  "consent" | "category" | "photo" | "location" | "comment" | "summary" | "sending" | "done";

export interface DraftPhoto {
  id: string;
  name: string;
  size: number;
}

export interface DraftLocation {
  lat: number;
  lon: number;
  address: string;
  note: string;
  source: "gps" | "map" | "search";
  inCity: boolean;
  approximate: boolean;
}

export type GeoState = "idle" | "locating" | "resolved" | "denied";

export interface BotState {
  step: BotStep;
  submissionId?: string;
  submissionAttempted?: boolean;
  consent: boolean;
  category: { id: string; name: string } | null;
  photos: DraftPhoto[];
  location: DraftLocation | null;
  geo: GeoState;
  locationConfirmed: boolean;
  comment: string | null;
  commentDone: boolean;
  result: { number: string; at: string } | null;
  error: string | null;
}

export type BotAction =
  | { type: "init"; hasConsent: boolean }
  | { type: "consent" }
  | { type: "category"; id: string; name: string }
  | { type: "addPhotos"; photos: DraftPhoto[] }
  | { type: "removePhoto"; id: string }
  | { type: "locating" }
  | { type: "located"; location: DraftLocation }
  | { type: "geoDenied" }
  | { type: "confirmLocation" }
  | { type: "setLocation"; location: DraftLocation }
  | { type: "comment"; text: string }
  | { type: "skipComment" }
  | { type: "submit" }
  | { type: "submitted"; number: string; at?: string }
  | { type: "failed"; error: string }
  | { type: "reset"; hasConsent: boolean };

export const initialState = (hasConsent: boolean): BotState => ({
  step: hasConsent ? "category" : "consent",
  consent: hasConsent,
  category: null,
  photos: [],
  location: null,
  geo: "idle",
  locationConfirmed: false,
  comment: null,
  commentDone: false,
  result: null,
  error: null,
});

/** Следующий незаполненный шаг — так правки на любом шаге не ломают порядок сценария. */
export function nextStep(s: BotState): BotStep {
  if (s.result) return "done";
  if (!s.consent) return "consent";
  if (!s.category) return "category";
  if (s.photos.length === 0) return "photo";
  if (!s.location || !s.locationConfirmed) return "location";
  if (!s.commentDone) return "comment";
  return "summary";
}

function advance(s: BotState): BotState {
  return { ...s, step: nextStep(s) };
}

export function botReducer(state: BotState, action: BotAction): BotState {
  switch (action.type) {
    case "init":
      // Согласие — свойство текущего пользователя, а не черновика: синхронизируем в обе стороны
      if (!action.hasConsent) return state.consent ? restoreDraft(state, false) : state;
      return state.step === "consent" ? advance({ ...state, consent: true }) : state;
    case "consent":
      return advance({ ...state, consent: true });
    case "category":
      return advance({ ...state, category: { id: action.id, name: action.name }, error: null });
    case "addPhotos": {
      if (state.step === "sending" || state.step === "done") return state;
      const room = MAX_PHOTOS - state.photos.length;
      const photos = [...state.photos, ...action.photos.slice(0, Math.max(0, room))];
      const error = action.photos.length > room ? `Можно приложить не больше ${MAX_PHOTOS} фото` : null;
      return advance({ ...state, photos, submissionId: state.submissionId ?? photos[0]?.id, error });
    }
    case "removePhoto":
      return advance({ ...state, photos: state.photos.filter((p) => p.id !== action.id) });
    case "locating":
      return { ...state, geo: "locating" };
    case "located":
      if (state.step !== "location" || state.geo !== "locating") return state;
      return { ...state, geo: "resolved", location: action.location, locationConfirmed: false };
    case "geoDenied":
      if (state.step !== "location" || state.locationConfirmed) return state;
      return { ...state, geo: "denied" };
    case "confirmLocation":
      return state.location ? advance({ ...state, locationConfirmed: true }) : state;
    case "setLocation":
      // Точка, выбранная вручную на карте, считается подтверждённой
      return advance({ ...state, location: action.location, geo: "resolved", locationConfirmed: true });
    case "comment": {
      const text = action.text.trim().slice(0, 1000);
      return advance({ ...state, comment: text || null, commentDone: true });
    }
    case "skipComment":
      return advance({ ...state, comment: null, commentDone: true });
    case "submit":
      if (nextStep(state) !== "summary") return { ...state, error: "Заполните все шаги заявки" };
      return { ...state, step: "sending", submissionAttempted: true, error: null };
    case "submitted":
      return {
        ...state,
        step: "done",
        result: { number: action.number, at: action.at ?? new Date().toISOString() },
        error: null,
      };
    case "failed":
      return { ...state, step: nextStep(state), error: action.error };
    case "reset":
      return initialState(action.hasConsent);
    default:
      return state;
  }
}

/** Можно ли отправлять: категория, ≥1 фото, подтверждённые координаты и согласие. */
export function canSubmit(s: BotState): boolean {
  return Boolean(s.consent && s.category && s.photos.length > 0 && s.location && s.locationConfirmed);
}

/**
 * Черновик хранится отдельно для каждого пользователя: `dk-bot-draft:<id пользователя>`.
 * Без привязки следующий житель в той же вкладке увидел бы чужую заявку (фото, адрес)
 * и унаследовал бы чужое согласие на обработку ПД.
 */
export const DRAFT_KEY_PREFIX = "dk-bot-draft";

export function draftKey(userId: string): string {
  return `${DRAFT_KEY_PREFIX}:${userId}`;
}

export function saveDraft(userId: string, state: BotState): void {
  try {
    const step = state.step === "sending" ? "summary" : state.step;
    sessionStorage.setItem(draftKey(userId), JSON.stringify({ ...state, step }));
  } catch {
    // sessionStorage недоступен (приватный режим) — черновик просто не сохраняется
  }
}

/**
 * Черновик после перезагрузки. Согласие берётся только у текущего пользователя:
 * если у него нет pd_consent_at, бот снова начинает с шага согласия.
 */
export function restoreDraft(draft: BotState, hasConsent: boolean): BotState {
  const restored: BotState = {
    ...draft,
    submissionId: draft.submissionId ?? draft.photos[0]?.id,
    geo: draft.geo === "locating" ? "idle" : draft.geo,
    error: null,
  };
  if (!hasConsent) {
    restored.consent = false;
    restored.step = restored.result ? "done" : nextStep(restored);
  }
  return restored;
}

export function loadDraft(userId: string, hasConsent: boolean): BotState | null {
  try {
    const raw = sessionStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BotState;
    if (!parsed || typeof parsed !== "object" || !("step" in parsed)) return null;
    return restoreDraft(parsed, hasConsent);
  } catch {
    return null;
  }
}

export function clearDraft(userId: string): void {
  try {
    sessionStorage.removeItem(draftKey(userId));
  } catch {
    // ничего
  }
}

/** Удалить черновики всех пользователей, кроме keepUserId (null — удалить все, включая старый общий ключ). */
export function purgeDrafts(keepUserId: string | null): void {
  try {
    const keep = keepUserId ? draftKey(keepUserId) : null;
    const doomed: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key || key === keep) continue;
      if (key === DRAFT_KEY_PREFIX || key.startsWith(`${DRAFT_KEY_PREFIX}:`)) doomed.push(key);
    }
    for (const key of doomed) sessionStorage.removeItem(key);
  } catch {
    // sessionStorage недоступен — удалять нечего
  }
}
