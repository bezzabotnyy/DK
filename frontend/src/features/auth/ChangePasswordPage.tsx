import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useSearchParams } from "react-router";
import { z } from "zod";

import { api } from "../../api/client";
import type { Me } from "../../api/types";
import { Button } from "../../components/ui/Button";
import { useToast } from "../../components/ui/Feedback";
import { Field, Input } from "../../components/ui/Input";
import { useDocumentTitle } from "../../lib/hooks";
import { homeFor, useAuth } from "./AuthProvider";
import { AuthShell, safeNext } from "./LoginPage";

const schema = z
  .object({
    current_password: z.string().min(1, "Введите текущий пароль"),
    new_password: z.string().min(8, "Новый пароль — не короче 8 символов").max(128),
    repeat: z.string(),
  })
  .refine((v) => v.new_password === v.repeat, { path: ["repeat"], message: "Пароли не совпадают" });
type FormValues = z.infer<typeof schema>;

export default function ChangePasswordPage() {
  useDocumentTitle("Смена пароля");
  const { user, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api("/auth/change-password", {
        body: { current_password: values.current_password, new_password: values.new_password },
      });
      const me = await api<Me>("/auth/me");
      setUser(me);
      toast.success("Пароль изменён");
      navigate(safeNext(params.get("next")) ?? homeFor(me), { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сменить пароль");
    }
  });

  return (
    <div className="flex min-h-[100dvh] flex-col bg-bg">
      <AuthShell
        title="Смена пароля"
        footer={
          <button
            type="button"
            className="font-semibold text-primary"
            onClick={() => void logout().then(() => navigate("/login"))}
          >
            Выйти
          </button>
        }
      >
        {user?.must_change_password && (
          <p className="mb-4 rounded-[10px] bg-primary-tint px-3 py-2 text-[14px] text-primary-strong">
            Администратор выдал временный пароль. Придумайте свой, чтобы продолжить работу.
          </p>
        )}
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label="Текущий пароль" error={errors.current_password?.message}>
            <Input type="password" autoComplete="current-password" {...register("current_password")} />
          </Field>
          <Field label="Новый пароль" error={errors.new_password?.message}>
            <Input type="password" autoComplete="new-password" {...register("new_password")} />
          </Field>
          <Field label="Повторите новый пароль" error={errors.repeat?.message}>
            <Input type="password" autoComplete="new-password" {...register("repeat")} />
          </Field>
          {error && (
            <p role="alert" className="rounded-[10px] bg-danger-tint px-3 py-2 text-[14px] text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" loading={isSubmitting} block>
            Сохранить пароль
          </Button>
        </form>
      </AuthShell>
    </div>
  );
}
