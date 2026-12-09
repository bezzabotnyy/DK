import { cn } from "../../lib/hooks";
import type { ProgressStep } from "../../lib/progress";
import { COLORS, statusStyle } from "../../lib/status";

const CURRENT_COLOR = statusStyle("IN_PROGRESS").marker ?? "#E8A317";

/** «Ход работ»: вертикальная линия с точками — пройденные синие, текущая цвета «В работе», будущие серые. */
export function Timeline({ steps }: { steps: ProgressStep[] }) {
  return (
    <ol className="relative flex flex-col">
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        const next = steps[index + 1];
        const lineActive = next && next.state !== "pending";
        const dot =
          step.state === "done"
            ? COLORS.primary
            : step.state === "current"
              ? CURRENT_COLOR
              : step.state === "rejected"
                ? COLORS.danger
                : null;
        return (
          <li key={step.key} className="relative flex gap-3 pb-3 last:pb-0">
            <div className="relative flex w-4 flex-none justify-center">
              {!last && (
                <span
                  aria-hidden
                  className="absolute top-3.5 bottom-[-6px] w-0.5"
                  style={{ backgroundColor: lineActive ? COLORS.primary : COLORS.border }}
                />
              )}
              <span
                aria-hidden
                className={cn(
                  "relative mt-[3px] h-3.5 w-3.5 rounded-full",
                  dot ? "" : "border-2 border-border-3 bg-surface",
                  step.state === "current" && "ring-4 ring-[#FFF1D6]",
                )}
                style={dot ? { backgroundColor: dot } : undefined}
              />
            </div>
            <div className="min-w-0">
              <div
                className={cn(
                  "text-[15px]",
                  step.state === "pending" ? "font-medium text-muted" : "font-semibold text-ink",
                  step.state === "rejected" && "text-danger",
                )}
              >
                {step.title}
                <span className="sr-only">
                  {step.state === "done"
                    ? " — пройден"
                    : step.state === "current"
                      ? " — текущий шаг"
                      : step.state === "pending"
                        ? " — впереди"
                        : ""}
                </span>
              </div>
              {(step.time || step.note) && (
                <div className="text-[13px] text-muted">
                  {[step.time, step.note].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
