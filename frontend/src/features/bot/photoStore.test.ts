import { describe, expect, it } from "vitest";

import { deletePhotos, getPhoto, photoKey, purgePhotos, putPhoto } from "./photoStore";

// В jsdom нет IndexedDB — проверяется кэш в памяти (та же логика ключей, что и в IndexedDB)
const A = "user-a";
const B = "user-b";
const blob = (text: string) => new Blob([text], { type: "image/jpeg" });

describe("фото черновика привязаны к пользователю", () => {
  it("житель не получает фото другого жителя", async () => {
    await putPhoto(A, "p1", blob("a"));
    expect(await getPhoto(A, "p1")).not.toBeNull();
    expect(await getPhoto(B, "p1")).toBeNull();
    expect(photoKey(A, "p1")).toBe("user-a/p1");
    await deletePhotos(A, ["p1"]);
    expect(await getPhoto(A, "p1")).toBeNull();
  });

  it("purgePhotos оставляет только фото текущего пользователя, с null — удаляет все", async () => {
    await putPhoto(A, "p1", blob("a"));
    await putPhoto(B, "p2", blob("b"));
    await purgePhotos(B);
    expect(await getPhoto(A, "p1")).toBeNull();
    expect(await getPhoto(B, "p2")).not.toBeNull();
    await purgePhotos(null);
    expect(await getPhoto(B, "p2")).toBeNull();
  });
});
