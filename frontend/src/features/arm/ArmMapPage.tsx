import { ArrowRight, X } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useLocation } from "react-router";

import { useArmMap, useArmVehicles } from "../../api/hooks";
import { Legend, LegendMark } from "../../components/map/Legend";
import type { MapMarker } from "../../components/map/MapView";
import { Card } from "../../components/ui/Card";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime } from "../../lib/format";
import { Checkbox } from "../../components/ui/Input";
import { useDocumentTitle } from "../../lib/hooks";
import { ARM_LEGEND, markerColor, VEHICLE_LEGEND, type StatusCode } from "../../lib/status";
import { VEHICLE_ID_PREFIX, VehicleCard, vehicleMarkers } from "./fleet";
import { FiltersBar, useArmFilters } from "./filters";

const MapView = lazy(() => import("../../components/map/MapView"));

/**
 * Все заявки, кроме отклонённых, включая непроверенные (отдельный цвет), и уборочная техника
 * организаций (ГЛОНАСС). Клик по маркеру — карточка заявки или сведения о машине.
 */
export default function ArmMapPage() {
  useDocumentTitle("Карта заявок");
  const location = useLocation();
  const { filters, update, reset, query } = useArmFilters();
  const { data } = useArmMap({
    ...query,
    number: undefined,
    unseen: undefined,
    status: query.status === "rejected" ? undefined : query.status,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const items = useMemo(() => data?.items ?? [], [data]);
  const markers: MapMarker[] = useMemo(
    () =>
      items.map((i) => ({
        id: i.number,
        lat: i.lat,
        lon: i.lon,
        color: markerColor(i.status as StatusCode, i.verified) ?? "#8592A3",
        label: `№ ${i.number}: ${i.title}, ${i.address}`,
      })),
    [items],
  );
  const item = items.find((i) => i.number === selected);

  const [showFleet, setShowFleet] = useState(true);
  const { data: fleetData } = useArmVehicles(showFleet);
  const fleetEnabled = fleetData?.enabled === true;
  const vehicles = useMemo(() => (showFleet ? (fleetData?.items ?? []) : []), [fleetData, showFleet]);
  const fleet = useMemo(() => vehicleMarkers(vehicles), [vehicles]);
  const vehicle = vehicles.find((v) => VEHICLE_ID_PREFIX + v.id === selected);

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-[28px] font-bold text-ink">Карта заявок</h1>
        <span className="text-[15px] text-muted">{data ? `${data.total} на карте` : ""}</span>
      </div>
      <FiltersBar filters={filters} update={update} reset={reset} showNumber={false} />
      <section className="relative h-[calc(100dvh-270px)] min-h-[480px] overflow-hidden rounded-card border border-border">
        <Suspense fallback={<div className="h-full w-full animate-pulse bg-map-land" />}>
          <MapView
            markers={markers}
            fleet={fleet}
            selectedId={selected}
            onSelect={setSelected}
            onMapClick={() => setSelected(null)}
            className="h-full w-full"
            label="Карта всех заявок"
          />
        </Suspense>
        {item && (
          <Card className="absolute left-4 top-4 z-[600] w-[320px] p-4 shadow-pop">
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Закрыть"
              className="absolute right-2 top-2 rounded-full p-1 text-ink-2 hover:bg-bg-2"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="text-[13px] text-muted">
              № {item.number} · {formatDateTime(item.created_at)}
            </div>
            <div className="mt-1 text-[16px] font-bold text-ink">{item.title}</div>
            <div className="text-[14px] text-ink-2">{item.address}</div>
            <div className="mt-2 flex items-center gap-2">
              <StatusBadge status={item.status as StatusCode} context="arm" size="sm" />
              {!item.verified && (
                <span className="text-[13px] font-semibold text-primary-strong">Ждёт проверки</span>
              )}
            </div>
            {item.contractor_name && (
              <div className="mt-1 text-[13px] text-muted">Исполнитель: {item.contractor_name}</div>
            )}
            <Link
              to={{ pathname: `/arm/requests/${item.number}`, search: location.search }}
              className="mt-2 inline-flex items-center gap-1 text-[15px] font-semibold"
            >
              Открыть карточку <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </Card>
        )}
        {vehicle && (
          <VehicleCard
            vehicle={vehicle}
            onClose={() => setSelected(null)}
            className="absolute left-4 top-4 z-[600] w-[320px]"
          />
        )}
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-[600] flex flex-wrap items-end gap-2">
          {(fleetEnabled || !showFleet) && (
            <Checkbox
              label={
                <span className="flex items-center gap-1.5">
                  <LegendMark item={VEHICLE_LEGEND} />
                  Уборочная техника
                </span>
              }
              checked={showFleet}
              onChange={(e) => {
                setShowFleet(e.target.checked);
                if (vehicle) setSelected(null);
              }}
              className="pointer-events-auto rounded-[12px] bg-surface/95 px-4 py-2.5 text-[14px] font-semibold shadow-sm"
            />
          )}
          <div className="pointer-events-auto rounded-[12px] bg-surface/95 px-4 py-2.5 shadow-sm">
            <Legend items={ARM_LEGEND} />
          </div>
        </div>
      </section>
    </div>
  );
}
