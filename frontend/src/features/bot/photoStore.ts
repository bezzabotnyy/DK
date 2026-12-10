/**
 * Фото черновика заявки хранятся в IndexedDB (в sessionStorage они не помещаются).
 * Ключ — `<id пользователя>/<id фото>`: фото одного жителя недоступны другому в той же вкладке,
 * а при выходе и смене пользователя их удаляет purgePhotos().
 */
const DB_NAME = "dk-bot";
const STORE = "photos";
const memory = new Map<string, Blob>();

export function photoKey(userId: string, id: string): string {
  return `${userId}/${id}`;
}

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    t.oncomplete = () => db.close();
  });
}

export async function putPhoto(userId: string, id: string, blob: Blob): Promise<void> {
  const key = photoKey(userId, id);
  memory.set(key, blob);
  await tx("readwrite", (s) => s.put(blob, key));
}

export async function getPhoto(userId: string, id: string): Promise<Blob | null> {
  const key = photoKey(userId, id);
  const cached = memory.get(key);
  if (cached) return cached;
  const blob = await tx<Blob>("readonly", (s) => s.get(key) as IDBRequest<Blob>);
  if (blob) memory.set(key, blob);
  return blob ?? null;
}

export async function deletePhotos(userId: string, ids: string[]): Promise<void> {
  for (const id of ids) {
    const key = photoKey(userId, id);
    memory.delete(key);
    await tx("readwrite", (s) => s.delete(key));
  }
}

/** Удалить фото черновиков всех пользователей, кроме keepUserId (null — удалить все). */
export async function purgePhotos(keepUserId: string | null): Promise<void> {
  const prefix = keepUserId ? `${keepUserId}/` : null;
  for (const key of [...memory.keys()]) {
    if (!prefix || !key.startsWith(prefix)) memory.delete(key);
  }
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const t = db.transaction(STORE, "readwrite");
    const store = t.objectStore(STORE);
    if (!prefix) {
      store.clear();
    } else {
      const cursorRequest = store.openKeyCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        if (!String(cursor.key).startsWith(prefix)) store.delete(cursor.primaryKey);
        cursor.continue();
      };
    }
    const done = () => {
      db.close();
      resolve();
    };
    t.oncomplete = done;
    t.onerror = done;
    t.onabort = done;
  });
}
