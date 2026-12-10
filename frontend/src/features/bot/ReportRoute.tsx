import { useNavigate } from "react-router";

import { useIsDesktop } from "../../lib/hooks";
import { useAuth } from "../auth/AuthProvider";
import { MapPage } from "../portal/MapPage";
import { BotPanel } from "./BotPanel";

/** /report: на телефоне — полноэкранный чат-бот; на компьютере — правая панель 420 px поверх карты. */
export default function ReportRoute() {
  const desktop = useIsDesktop();
  const navigate = useNavigate();
  const { user } = useAuth();
  // key: при смене пользователя панель создаётся заново и читает только его черновик
  const panelKey = user?.id ?? "anonymous";
  if (desktop) {
    return (
      <MapPage
        title="Сообщить о проблеме"
        panel={
          <div className="absolute inset-y-0 right-0 z-[900] flex w-[420px] max-w-full flex-col border-l border-border bg-bg shadow-pop">
            <BotPanel key={panelKey} onClose={() => navigate("/")} />
          </div>
        }
      />
    );
  }
  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-bg">
      <BotPanel key={panelKey} onClose={() => navigate(-1)} />
    </div>
  );
}
