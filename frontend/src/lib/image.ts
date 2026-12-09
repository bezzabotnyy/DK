/** Сжатие фото в браузере перед загрузкой: длинная сторона до 2560 px, JPEG. */
export const MAX_SIDE = 2560;

export async function compressImage(file: File, maxSide = MAX_SIDE, quality = 0.85): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Это не фото");
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.type === "image/jpeg" && file.size < 3 * 1024 * 1024) {
    closeBitmap(bitmap);
    return file;
  }
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Браузер не умеет сжимать фото");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap as CanvasImageSource, 0, 0, width, height);
  closeBitmap(bitmap);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Не удалось сжать фото"))),
      "image/jpeg",
      quality,
    ),
  );
}

type Bitmapish = ImageBitmap | HTMLImageElement;

async function loadBitmap(file: File): Promise<Bitmapish> {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // некоторые браузеры не поддерживают опции — пробуем через <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function closeBitmap(bitmap: Bitmapish): void {
  if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
}
