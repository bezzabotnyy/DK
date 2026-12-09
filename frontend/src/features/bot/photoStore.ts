/** Фото черновика заявки хранятся в IndexedDB: в sessionStorage они не помещаются. */
const DB_NAME = "dk-bot";
const STORE = "photos";
const memory = new Map<string, Blob>();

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

export async function putPhoto(id: string, blob: Blob): Promise<void> {
  memory.set(id, blob);
  await tx("readwrite", (s) => s.put(blob, id));
}

export async function getPhoto(id: string): Promise<Blob | null> {
  const cached = memory.get(id);
  if (cached) return cached;
  const blob = await tx<Blob>("readonly", (s) => s.get(id) as IDBRequest<Blob>);
  if (blob) memory.set(id, blob);
  return blob ?? null;
}

export async function deletePhotos(ids: string[]): Promise<void> {
  for (const id of ids) {
    memory.delete(id);
    await tx("readwrite", (s) => s.delete(id));
  }
}
