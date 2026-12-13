import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";

import { usePublicStatus } from "../../api/hooks";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field, Input } from "../../components/ui/Input";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { extractNumber, formatDate, formatDateTime } from "../../lib/format";
import { useDocumentTitle } from "../../lib/hooks";
import type { StatusCode } from "../../lib/status";

/** Статус заявки по номеру — доступен всем, без персональных данных. */
export default function StatusPage() {
  useDocumentTitle("Статус заявки");
  const [params, setParams] = useSearchParams();
  const number = params.get("number");
  const [value, setValue] = useState(number ?? "");
  const [inputError, setInputError] = useState<string | null>(null);
  // «Назад», ссылка с номером или переход из другой страницы меняют только URL —
  // поле ввода должно показывать тот же номер, что и результат.
  useEffect(() => {
    setValue(number ?? "");
    setInputError(null);
  }, [number]);
  const { data, error, isFetching } = usePublicStatus(number);

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-4 py-8">
      <h1 className="text-[26px] font-bold text-ink">Статус заявки по номеру</h1>
      <Card className="p-5">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            const n = extractNumber(value);
            if (!n) {
              setInputError("Номер выглядит так: 2026-0147");
              return;
            }
            setInputError(null);
            setParams({ number: n });
          }}
        >
          <Field label="Номер заявки" error={inputError} className="flex-1">
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="2026-0147"
              inputMode="numeric"
            />
          </Field>
          <Button type="submit" icon={<Search className="h-4 w-4" aria-hidden />} loading={isFetching}>
            Узнать статус
          </Button>
        </form>
      </Card>
      {error && (
        <Card className="p-5 text-[15px] text-danger" role="alert">
          {error.message}
        </Card>
      )}
      {data && (
        <Card className="flex flex-col gap-2 p-5" aria-live="polite">
          <div className="text-[14px] text-muted">
            Заявка № {data.number} · {data.category} · поступила {formatDate(data.created_at)}
          </div>
          <StatusBadge status={data.status as StatusCode} verified={data.verified} className="self-start" />
          <div className="text-[15px] text-ink-2">
            {data.status_label} с {formatDateTime(data.status_since)}
            {data.status === "NEW" && !data.verified && " · ждёт проверки менеджером"}
          </div>
        </Card>
      )}
    </div>
  );
}
