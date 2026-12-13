import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchImageUrl, releaseImageUrl } from "./client";
import { attachImageCleanup } from "./hooks";

const png = () => new Response(new Blob(["x"], { type: "image/png" }), { status: 200 });

describe("blob: URL фотографий", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("повторная загрузка того же фото освобождает предыдущий адрес", async () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValueOnce("blob:first").mockReturnValueOnce("blob:second");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => png()));

    expect(await fetchImageUrl("/files/1/thumb")).toBe("blob:first");
    expect(await fetchImageUrl("/files/1/thumb")).toBe("blob:second");

    expect(revoke).toHaveBeenCalledWith("blob:first");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("releaseImageUrl освобождает адрес и не падает на неизвестном пути", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:only");
    vi.stubGlobal("fetch", vi.fn(async () => png()));

    await fetchImageUrl("/files/2/thumb");
    releaseImageUrl("/files/2/thumb");
    releaseImageUrl("/files/2/thumb");

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith("blob:only");
  });

  it("уход записи из кэша запросов освобождает память под фото", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cached");
    vi.stubGlobal("fetch", vi.fn(async () => png()));

    const queryClient = new QueryClient();
    attachImageCleanup(queryClient);
    const url = await fetchImageUrl("/files/3/thumb");
    queryClient.setQueryData(["image", "/files/3/thumb"], url);
    queryClient.removeQueries({ queryKey: ["image", "/files/3/thumb"] });

    expect(revoke).toHaveBeenCalledWith("blob:cached");
  });
});
