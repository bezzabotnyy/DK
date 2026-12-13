"""Приём фотографий: проверка по содержимому, удаление EXIF (152-ФЗ), ужатие и миниатюра."""

import io
import uuid
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import get_settings
from app.core.errors import AppError
from app.models import Photo

MAX_BYTES = 10 * 1024 * 1024
MAX_SIDE = 2560
THUMB_SIDE = 480
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_PHOTOS_PER_REQUEST = 5

# Защита от «декомпрессионных бомб»: 40 Мп с запасом покрывает любые камеры телефонов.
# Сам PIL на 40–80 Мп выдаёт только предупреждение, поэтому проверяем размеры явно.
MAX_PIXELS = 40_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


@dataclass
class ProcessedImage:
    data: bytes
    thumb: bytes
    width: int
    height: int
    mime: str = "image/jpeg"


def _invalid(detail: str, code: str = "invalid_image") -> AppError:
    return AppError(422, code, detail)


def process_image(raw: bytes) -> ProcessedImage:
    if len(raw) == 0:
        raise _invalid("Пустой файл")
    if len(raw) > MAX_BYTES:
        raise _invalid("Фото больше 10 МБ", "file_too_large")
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            fmt = probe.format
            # Проверяем до load(): иначе гигабайты пикселей успеют развернуться в памяти
            if (probe.width or 0) * (probe.height or 0) > MAX_PIXELS:
                raise _invalid("Слишком большое фото: больше 40 Мп", "unsupported_image")
            probe.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise _invalid("Файл не похож на фото. Подходят JPEG, PNG и WebP", "unsupported_image") from exc
    if fmt not in ALLOWED_FORMATS:
        raise _invalid("Формат не поддерживается. Подходят JPEG, PNG и WebP", "unsupported_image")

    try:
        image: Image.Image = Image.open(io.BytesIO(raw))
        image.load()
        # Поворот по EXIF применяем к пикселям, а сами метаданные (в т.ч. GPS) не сохраняем
        image = ImageOps.exif_transpose(image) or image
    except (OSError, Image.DecompressionBombError) as exc:
        raise _invalid("Не удалось прочитать фото", "unsupported_image") from exc

    if image.mode in ("RGBA", "LA", "P"):
        rgba = image.convert("RGBA")
        background = Image.new("RGB", rgba.size, (255, 255, 255))
        background.paste(rgba, mask=rgba.split()[-1])
        image = background
    elif image.mode != "RGB":
        image = image.convert("RGB")

    image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    full = io.BytesIO()
    # Новый файл без exif/icc/xmp: сохраняем только пиксели
    image.save(full, format="JPEG", quality=85, optimize=True)

    thumb_img = image.copy()
    thumb_img.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.Resampling.LANCZOS)
    thumb = io.BytesIO()
    thumb_img.save(thumb, format="JPEG", quality=80, optimize=True)

    return ProcessedImage(
        data=full.getvalue(), thumb=thumb.getvalue(), width=image.width, height=image.height
    )


def upload_root() -> Path:
    root = Path(get_settings().upload_dir)
    root.mkdir(parents=True, exist_ok=True)
    return root


def store_photo(
    processed: ProcessedImage, *, request_id: uuid.UUID, kind: str, uploaded_by: uuid.UUID | None
) -> Photo:
    """Пишет файлы со случайными именами и возвращает несохранённую запись Photo."""
    name = uuid.uuid4().hex
    rel_dir = Path(name[:2])
    root = upload_root()
    (root / rel_dir).mkdir(parents=True, exist_ok=True)
    rel_full = rel_dir / f"{name}.jpg"
    rel_thumb = rel_dir / f"{name}_t.jpg"
    (root / rel_full).write_bytes(processed.data)
    (root / rel_thumb).write_bytes(processed.thumb)
    return Photo(
        request_id=request_id,
        kind=kind,
        uploaded_by=uploaded_by,
        path=rel_full.as_posix(),
        thumb_path=rel_thumb.as_posix(),
        mime=processed.mime,
        size=len(processed.data),
        width=processed.width,
        height=processed.height,
    )


def resolve_path(rel: str) -> Path:
    root = upload_root().resolve()
    path = (root / rel).resolve()
    if root not in path.parents:
        raise AppError(404, "not_found", "Файл не найден")
    return path
