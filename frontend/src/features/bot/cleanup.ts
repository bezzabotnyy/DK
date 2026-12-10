import { purgeDrafts } from "./botReducer";
import { purgePhotos } from "./photoStore";

/**
 * Удалить черновики чат-бота (sessionStorage) и их фото (IndexedDB) всех пользователей, кроме keepUserId.
 * Вызывается из AuthProvider: при выходе — с null (удалить всё), при входе — с id нового пользователя.
 */
export async function purgeBotData(keepUserId: string | null): Promise<void> {
  purgeDrafts(keepUserId);
  try {
    await purgePhotos(keepUserId);
  } catch {
    // IndexedDB недоступна — фото и не сохранялись
  }
}
