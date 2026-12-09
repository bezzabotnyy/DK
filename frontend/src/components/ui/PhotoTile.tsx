import { Clock, ImageIcon, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuthImage } from "../../api/hooks";
import { cn } from "../../lib/hooks";

/** Серая штриховка — фон-заглушка, пока фото грузится, и в превью без фото (как на макетах). */
export const hatch =
  "bg-[repeating-linear-gradient(135deg,#E4E9F0_0,#E4E9F0_14px,#EDF0F4_14px,#EDF0F4_28px)]";

export function AuthImage({
  path,
  alt,
  className,
  fallbackLabel,
}: {
  path: string | null | undefined;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}) {
  const { data, isError } = useAuthImage(path);
  if (!path || isError || !data) {
    return (
      <div className={cn(hatch, "flex items-center justify-center text-[14px] text-muted", className)}>
        {fallbackLabel ?? (isError ? "Фото недоступно" : "")}
      </div>
    );
  }
  return <img src={data} alt={alt} className={cn("object-cover", className)} />;
}

/** Плитка фото: по клику — просмотр в полном размере. */
export function PhotoTile({
  thumb,
  full,
  alt,
  className,
  label,
}: {
  thumb: string | null | undefined;
  full?: string | null;
  alt: string;
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => full && setOpen(true)}
        disabled={!full}
        className={cn("block overflow-hidden rounded-[12px] text-left", className)}
        aria-label={full ? `${alt}: открыть в полном размере` : alt}
      >
        <AuthImage path={thumb} alt={alt} className="h-full w-full" fallbackLabel={label} />
      </button>
      {open && full && <Lightbox path={full} alt={alt} onClose={() => setOpen(false)} />}
    </>
  );
}

export function Lightbox({ path, alt, onClose }: { path: string; alt: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      className="fixed inset-0 z-[2000] flex items-center justify-center bg-ink/80 p-4"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Закрыть"
        className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-ink"
      >
        <X className="h-5 w-5" />
      </button>
      <div onClick={(e) => e.stopPropagation()} className="max-h-full max-w-5xl">
        <AuthImage path={path} alt={alt} className="max-h-[85vh] w-auto rounded-[12px] object-contain" />
      </div>
    </div>
  );
}

/** Пустая рамка для фото «После». */
export function PhotoPlaceholder({ text, className }: { text: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-[12px] border-2 border-dashed border-border-3 bg-surface px-4 text-center text-[14px] text-muted",
        className,
      )}
    >
      <Clock className="h-5 w-5 text-ink-2" aria-hidden />
      <span>{text}</span>
    </div>
  );
}

export function ThumbIcon({ className }: { className?: string }) {
  return (
    <div className={cn(hatch, "flex items-center justify-center rounded-[10px] text-ink-2", className)}>
      <ImageIcon className="h-5 w-5" aria-hidden />
    </div>
  );
}
