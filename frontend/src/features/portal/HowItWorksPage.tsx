import { Camera, CheckCircle2, ClipboardCheck, HardHat, MessageCircle } from "lucide-react";
import { Link } from "react-router";

import { ButtonLink } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { useDocumentTitle } from "../../lib/hooks";

const steps = [
  {
    icon: MessageCircle,
    title: "Сообщите о проблеме в чат-боте",
    text: "Выберите категорию: яма, гололёд, снежный занос, дорожный знак или тротуар. Нужна регистрация и согласие на обработку данных.",
  },
  {
    icon: Camera,
    title: "Приложите фото и место",
    text: "Без фото заявку принять нельзя. Место определяется по геопозиции, его можно уточнить на карте. Бот сразу выдаст номер заявки.",
  },
  {
    icon: ClipboardCheck,
    title: "Менеджер проверит заявку",
    text: "Проверенная заявка появляется на публичной карте работ. Ложные и повторные заявки отклоняются с указанием причины.",
  },
  {
    icon: HardHat,
    title: "Исполнитель возьмёт её в работу",
    text: "Исполнитель назначается по закреплению улиц. Когда бригада выедет на место, статус сменится на «В работе».",
  },
  {
    icon: CheckCircle2,
    title: "Работа выполнена — с фото «После»",
    text: "Закрыть заявку без фотоотчёта нельзя. О каждой смене статуса бот напишет вам сообщение.",
  },
];

export default function HowItWorksPage() {
  useDocumentTitle("Как это работает");
  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 px-4 py-8">
      <h1 className="text-[28px] font-bold text-ink">Как это работает</h1>
      <p className="text-[16px] text-ink-2">
        «Дорожный Контроль» — сервис администрации Костромы для заявок о состоянии дорог и зимней уборке.
      </p>
      <ol className="flex flex-col gap-3">
        {steps.map((step, i) => (
          <li key={step.title}>
            <Card className="flex gap-4 p-5">
              <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-primary-tint text-primary-strong">
                <step.icon className="h-5 w-5" aria-hidden />
              </span>
              <div>
                <h2 className="text-[17px] font-semibold text-ink">
                  {i + 1}. {step.title}
                </h2>
                <p className="mt-1 text-[15px] text-ink-2">{step.text}</p>
              </div>
            </Card>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        <ButtonLink to="/report">Сообщить о проблеме</ButtonLink>
        <ButtonLink to="/status" variant="secondary">
          Узнать статус по номеру
        </ButtonLink>
      </div>
      <p className="text-[14px] text-muted">
        Как мы обрабатываем персональные данные — в <Link to="/privacy">политике</Link>.
      </p>
    </div>
  );
}
