import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";

import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field, Input } from "../../components/ui/Input";
import { useDocumentTitle } from "../../lib/hooks";
import { homeFor, useAuth } from "./AuthProvider";

const schema = z.object({
  email: z.string().trim().min(1, "Введите e-mail").email("Некорректный e-mail"),
  password: z.string().min(1, "Введите пароль"),
});
type FormValues = z.infer<typeof schema>;

/** Безопасный адрес возврата: только внутренние пути. */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  return next;
}

export function AuthShell({
  title,
  children,
  footer,
}: {
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 items-start justify-center px-4 py-8 md:items-center">
      <Card className="w-full max-w-[420px] p-6">
        <h1 className="mb-5 text-[24px] font-bold text-ink">{title}</h1>
        {children}
        {footer && <div className="mt-5 text-center text-[14px] text-ink-2">{footer}</div>}
      </Card>
    </div>
  );
}

export default function LoginPage() {
  useDocumentTitle("Вход");
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  if (user) return <Navigate to={next ?? homeFor(user)} replace />;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const me = await login(values.email, values.password);
      const destination = next ?? homeFor(me);
      navigate(me.must_change_password ? "/change-password?next=" + encodeURIComponent(destination) : destination, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось войти");
    }
  });

  return (
    <AuthShell
      title="Вход"
      footer={
        <>
          Нет учётной записи?{" "}
          <Link to={`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-semibold">
            Зарегистрироваться
          </Link>
        </>
      }
    >
      {next === "/report" && (
        <p className="mb-4 rounded-[10px] bg-primary-tint px-3 py-2 text-[14px] text-primary-strong">
          Чтобы сообщить о проблеме, войдите или зарегистрируйтесь — после этого откроется чат-бот.
        </p>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label="E-mail" error={errors.email?.message}>
          <Input
            type="email"
            autoComplete="email"
            inputMode="email"
            {...register("email")}
            aria-invalid={!!errors.email}
          />
        </Field>
        <Field label="Пароль" error={errors.password?.message}>
          <Input
            type="password"
            autoComplete="current-password"
            {...register("password")}
            aria-invalid={!!errors.password}
          />
        </Field>
        {error && (
          <p role="alert" className="rounded-[10px] bg-danger-tint px-3 py-2 text-[14px] text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" loading={isSubmitting} block>
          Войти
        </Button>
      </form>
    </AuthShell>
  );
}
