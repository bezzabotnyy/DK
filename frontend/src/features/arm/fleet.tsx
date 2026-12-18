import type L from "leaflet";
import { Crosshair, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useArmVehicles } from "../../api/hooks";
import type { ContractorBrief, Vehicle } from "../../api/types";
import type { MapMarker } from "../../components/map/MapView";
import { Card } from "../../components/ui/Card";
import { cn } from "../../lib/hooks";
import { COLORS, VEHICLE_MARKER } from "../../lib/status";

const MapView = lazy(() => import("../../components/map/MapView"));

/** Маркеры техники и заявок живут на одной карте: у техники свой префикс id. */
export const VEHICLE_ID_PREFIX = "v:";

export function vehicleMarkers(items: Vehicle[]): MapMarker[] {
  return items.map((v) => ({
    id: VEHICLE_ID_PREFIX + v.id,
    lat: v.lat,
    lon: v.lon,
    color: VEHICLE_MARKER,
    shape: "square",
    label: [v.code, v.kind, v.contractor?.name].filter(Boolean).join(" · "),
  }));
}

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}

/** «350 м», «1,2 км». */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} м`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} км`;
}

export interface ContractorFleet {
  contractor: ContractorBrief;
  /** Ближайшая к точке машина организации. */
  vehicle: Vehicle;
  distance: number;
}

/** Для каждой организации — её ближайшая к точке машина; от ближней организации к дальней. */
export function nearestByContractor(items: Vehicle[], lat: number, lon: number): ContractorFleet[] {
  const best = new Map<string, ContractorFleet>();
  for (const vehicle of items) {
    if (!vehicle.contractor) continue;
    const distance = distanceM(lat, lon, vehicle.lat, vehicle.lon);
    const prev = best.get(vehicle.contractor.id);
    if (!prev || distance < prev.distance) {
      best.set(vehicle.contractor.id, { contractor: vehicle.contractor, vehicle, distance });
    }
  }
  return [...best.values()].sort((a, b) => a.distance - b.distance);
}

function updatedAt(value: string): string {
  return new Date(value).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow" });
}

/** Сведения о выбранной машине на карте АРМ. */
export function VehicleCard({
  vehicle,
  onClose,
  className,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  className?: string;
}) {
  return (
    <Card className={cn("p-4 shadow-pop", className)}>
      <button
        type="button"
        onClick={onClose}
        aria-label="Закрыть"
        className="absolute right-2 top-2 rounded-full p-1 text-ink-2 hover:bg-bg-2"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="text-[13px] text-muted">Техника · {vehicle.code}</div>
      <div className="mt-1 text-[16px] font-bold text-ink">{vehicle.kind}</div>
      <div className="text-[14px] text-ink-2">{vehicle.contractor?.name ?? "Организация не указана"}</div>
      <div className="mt-2 text-[13px] text-muted">
        {vehicle.status} · данные ГЛОНАСС на {updatedAt(vehicle.updated_at)} МСК
      </div>
    </Card>
  );
}

/**
 * Техника рядом с заявкой при назначении исполнителя: мини-карта и организации,
 * отсортированные по расстоянию до их ближайшей машины. Нажатие выбирает организацию.
 */
export function NearbyFleet({
  lat,
  lon,
  caption,
  selectable,
  currentId,
  picked,
  onPick,
}: {
  lat: number;
  lon: number;
  /** Подпись над булавкой заявки, например «Заявка № 2026-0147». */
  caption: string;
  /** Организации, которые можно выбрать (активные, кроме текущей при переназначении). */
  selectable: Set<string>;
  currentId?: string;
  picked: string;
  onPick: (contractorId: string) => void;
}) {
  const { data } = useArmVehicles(true);
  const [map, setMap] = useState<L.Map | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const items = useMemo(() => data?.items ?? [], [data]);
  const ranked = useMemo(() => nearestByContractor(items, lat, lon), [items, lat, lon]);
  const markers = useMemo(() => vehicleMarkers(items), [items]);

  // Заявка и три ближайшие машины в кадре. Сверху запас под булавку с подписью:
  // остриё булавки стоит в точке, а сама она и подпись — выше.
  const showRequest = useCallback(
    (animate: boolean) => {
      if (!map) return;
      const points: [number, number][] = [
        [lat, lon],
        ...ranked.slice(0, 3).map((r): [number, number] => [r.vehicle.lat, r.vehicle.lon]),
      ];
      map.fitBounds(points, {
        paddingTopLeft: [28, 84],
        paddingBottomRight: [56, 24],
        maxZoom: 16,
        animate,
      });
    },
    [map, ranked, lat, lon],
  );

  // Один раз на заявку; дальше карту двигает менеджер, а «К заявке» возвращает её.
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    const key = `${lat},${lon}`;
    if (!map || ranked.length === 0 || fitted.current === key) return;
    fitted.current = key;
    showRequest(false);
  }, [map, ranked, lat, lon, showRequest]);

  if (!data?.enabled) return null;

  const pickVehicle = (markerId: string) => {
    setSelected(markerId);
    const vehicle = items.find((v) => VEHICLE_ID_PREFIX + v.id === markerId);
    if (vehicle?.contractor && selectable.has(vehicle.contractor.id)) onPick(vehicle.contractor.id);
  };

  return (
    <div className="mt-4 flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">Техника рядом</h3>
        <span className="text-[12px] text-muted">ГЛОНАСС, обновляется каждые 5 с</span>
      </div>
      <div className="relative">
        <Suspense fallback={<div className="h-[260px] animate-pulse rounded-[12px] bg-map-land" />}>
          <MapView
            mapRef={setMap}
            markers={[]}
            fleet={markers}
            pin={{ lat, lon, label: `Место заявки: ${caption}`, caption, accent: true }}
            selectedId={selected}
            onSelect={pickVehicle}
            onMapClick={() => setSelected(null)}
            center={[lat, lon]}
            zoom={14}
            cluster={false}
            controlsClassName="right-2 top-2"
            className="h-[260px] rounded-[12px] border border-border"
            label="Техника рядом с местом заявки"
          />
        </Suspense>
        <button
          type="button"
          onClick={() => showRequest(true)}
          className="absolute bottom-2 left-2 z-[600] inline-flex items-center gap-1.5 rounded-[10px] bg-surface/95 px-2.5 py-1.5 text-[13px] font-semibold text-ink shadow-sm hover:bg-surface"
        >
          <Crosshair className="h-4 w-4 text-danger" aria-hidden /> К заявке
        </button>
      </div>
      <ul
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-2"
        aria-label="Обозначения"
      >
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-2.5 w-2.5 rounded-full"
            style={{ background: COLORS.danger }}
          />
          Место заявки
        </li>
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-2.5 w-2.5 rounded-[3px]"
            style={{ background: VEHICLE_MARKER }}
          />
          Техника организаций
        </li>
      </ul>
      {ranked.length === 0 ? (
        <p className="text-[13px] text-muted">Нет данных о технике организаций.</p>
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label="Ближайшая техника организаций">
          {ranked.map((r, index) => {
            const id = r.contractor.id;
            const isCurrent = id === currentId;
            const canPick = selectable.has(id);
            return (
              <li key={id}>
                <button
                  type="button"
                  disabled={!canPick}
                  aria-pressed={picked === id}
                  onClick={() => {
                    onPick(id);
                    setSelected(VEHICLE_ID_PREFIX + r.vehicle.id);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-[10px] border px-3 py-2 text-left",
                    picked === id ? "border-primary bg-primary-tint" : "border-border bg-surface",
                    canPick ? "hover:border-primary" : "cursor-default opacity-70",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold text-ink">{r.contractor.name}</span>
                    <span className="block text-[12px] text-muted">
                      {r.vehicle.code} · {r.vehicle.kind}
                      {isCurrent ? " · назначена сейчас" : index === 0 ? " · ближе всех" : ""}
                    </span>
                  </span>
                  <span className="flex-none text-[14px] font-semibold tabular-nums text-ink">
                    {formatDistance(r.distance)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
