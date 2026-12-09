import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";

import { Button } from "../../components/ui/Button";
import { Field, Input } from "../../components/ui/Input";
import { useDocumentTitle } from "../../lib/hooks";
import { formatPhoneInput, isCompletePhone } from "../../lib/phone";
import { homeFor, useAuth } from "./AuthProvider";
import { AuthShell, safeNext } from "./LoginPage";

const schema = z.object({
  full_name: z.string().trim().min(1, "Как к вам обращаться?").max(200),
  email: z.string().trim().min(1, "Введите e-mail").email("Некорректный e-mail"),
  phone: z
    .string()
    .optional()
    .refine((v) => !v || v === "+7" || isCompletePhone(v), "Номер телефона неполный"),
  password: z.string().min(8, "Пароль — не короче 8 символов").max(128),
  pd_consent: z.literal(true, { error: "Без согласия на обработку данных регистрация невозможна" }),
});
type FormValues = z.input<typeof schema>;

export default function RegisterPage() {
  useDocumentTitle("Регистрация");
  const { register: signUp, user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { phone: "", pd_consent: false as unknown as true },
  });

  if (user) return <Navigate to={next ?? homeFor(user)} replace />;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const phone = values.phone && values.phone !== "+7" ? values.phone : null;
      const me = await signUp({
        email: values.email,
        password: values.password,
        full_name: values.full_name,
        phone,
      });
      navigate(next ?? homeFor(me), { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось зарегистрироваться");
    }
  });

  return (
    <AuthShell
      title="Регистрация жителя"
      footer={
        <>
          Уже зарегистрированы?{" "}
          <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-semibold">
            Войти
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label="Имя" error={errors.full_name?.message}>
          <Input autoComplete="name" {...register("full_name")} aria-invalid={!!errors.full_name} />
        </Field>
        <Field label="E-mail" error={errors.email?.message}>
          <Input
            type="email"
            autoComplete="email"
            inputMode="email"
            {...register("email")}
            aria-invalid={!!errors.email}
          />
        </Field>
        <Field
          label="Телефон (по желанию)"
          error={errors.phone?.message}
          hint="Менеджер позвонит, только если нужно уточнить место"
        >
          <Controller
            control={control}
            name="phone"
            render={({ field }) => (
              <Input
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="+7 900 000-00-00"
                value={field.value ?? ""}
                onChange={(e) => field.onChange(e.target.value ? formatPhoneInput(e.target.value) : "")}
                onBlur={field.onBlur}
              />
            )}
          />
        </Field>
        <Field label="Пароль" error={errors.password?.message} hint="Не короче 8 символов">
          <Input
            type="password"
            autoComplete="new-password"
            {...register("password")}
            aria-invalid={!!errors.password}
          />
        </Field>
        <label className="flex items-start gap-2.5 text-[14px] text-ink">
          <input
            type="checkbox"
            className="mt-0.5 h-[18px] w-[18px] flex-none accent-primary"
            {...register("pd_consent")}
          />
          <span>
            Согласен на обработку персональных данных по{" "}
            <Link to="/privacy" target="_blank" className="font-semibold">
              политике
            </Link>{" "}
            (152-ФЗ)
          </span>
        </label>
        {errors.pd_consent && (
          <p role="alert" className="-mt-2 text-[13px] text-danger">
            {errors.pd_consent.message}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-[10px] bg-danger-tint px-3 py-2 text-[14px] text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" loading={isSubmitting} block>
          Зарегистрироваться
        </Button>
      </form>
    </AuthShell>
  );
}
