import { useNavigate } from "react-router";

import { useIsDesktop } from "../../lib/hooks";
import { MapPage } from "../portal/MapPage";
import { BotPanel } from "./BotPanel";

/** /report: на телефоне — полноэкранный чат-бот; на компьютере — правая панель 420 px поверх карты. */
export default function ReportRoute() {
  const desktop = useIsDesktop();
  const navigate = useNavigate();
  if (desktop) {
    return (
      <MapPage
        title="Сообщить о проблеме"
        panel={
          <div className="absolute inset-y-0 right-0 z-[900] flex w-[420px] max-w-full flex-col border-l border-border bg-bg shadow-pop">
            <BotPanel onClose={() => navigate("/")} />
          </div>
        }
      />
    );
  }
  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-bg">
      <BotPanel onClose={() => navigate(-1)} />
    </div>
  );
}
