import type { Map as LeafletMap } from "leaflet";
import { ChevronDown, ChevronRight, CircleHelp, SlidersHorizontal, X } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router";

import { useCategories, useNearby, usePublicMap, useVehicles } from "../../api/hooks";
import type { GeoResult, PublicMapItem } from "../../api/types";
import { AddressSearch } from "../../components/map/AddressSearch";
import { Legend, LegendMark } from "../../components/map/Legend";
import type { MapMarker } from "../../components/map/MapView";
import { LogoMark } from "../../components/ui/Brand";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { Skeleton } from "../../components/ui/Feedback";
import { Checkbox } from "../../components/ui/Input";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDayMonth, formatDayMonthTime, formatTime } from "../../lib/format";
import { cn, useDebounced, useDocumentTitle, useIsMobile } from "../../lib/hooks";
import { markerColor, PUBLIC_LEGEND, VEHICLE_LEGEND, VEHICLE_MARKER, type StatusCode } from "../../lib/status";
import { NotificationsBell } from "./NotificationsBell";

const MapView = lazy(() => import("../../components/map/MapView"));

const MAP_NOTE = "На карте только заявки, проверенные менеджером";
// Радиус выбранного маркера (15 px) и его ореол (8 px) в markerIcon.
const MARKER_CLEARANCE = 23;

function since(item: PublicMapItem): string {
  return item.status === "IN_PROGRESS" || item.status === "DONE"
    ? `с ${formatDayMonth(item.status_since)}`
    : formatDayMonth(item.status_since);
}

/** Карточка выбранной заявки — всплывающая на компьютере и в шторке на телефоне. */
function SelectedCard({
  item,
  onClose,
  className,
}: {
  item: PublicMapItem;
  onClose: () => void;
  className?: string;
}) {
  return (
    <div className={cn("relative [overflow-wrap:anywhere]", className)}>
      <button
        type="button"
        onClick={onClose}
        aria-label="Закрыть карточку заявки"
        className="absolute right-0 top-0 rounded-full p-1 text-ink-2 hover:bg-bg-2"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="pr-8 text-[13px] text-muted">Заявка № {item.number}</div>
      <div className="mt-1 flex items-start justify-between gap-2">
        <div className="text-[17px] font-bold leading-snug text-ink">{item.title}</div>
      </div>
      <div className="mt-1 text-[15px] text-ink-2">{item.address}</div>
      <StatusBadge status={item.status as StatusCode} verified className="mt-2" />
      {item.contractor_name && (
        <div className="mt-2 text-[13px] text-muted">
          Исполнитель: {item.contractor_name} · с {formatDayMonthTime(item.status_since)}
        </div>
      )}
    </div>
  );
}

function MarkerCard({ map, item, onClose }: { map: LeafletMap; item: PublicMapItem; onClose: () => void }) {
  const cardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const area = card?.parentElement;
    if (!card || !area) return;

    const position = () => {
      const point = map.latLngToContainerPoint([item.lat, item.lon]);
      const container = map.getContainer().getBoundingClientRect();
      const bounds = area.getBoundingClientRect();
      const x = point.x + container.left - bounds.left;
      const y = point.y + container.top - bounds.top;
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      const above = y - MARKER_CLEARANCE - height;
      const below = y + MARKER_CLEARANCE;
      let left = x - width / 2;
      let top = above >= 0 ? above : below;
      // Высокую карточку размещаем сбоку, если над точкой и под ней тесно.
      if (above < 0 && below + height > bounds.height) {
        left = x < bounds.width / 2 ? x + MARKER_CLEARANCE : x - MARKER_CLEARANCE - width;
        top = y - height / 2;
      }
      card.style.left = `${Math.max(0, Math.min(left, bounds.width - width))}px`;
      card.style.top = `${Math.max(0, Math.min(top, bounds.height - height))}px`;
    };

    position();
    map.on("move resize", position);
    const observer = new ResizeObserver(position);
    observer.observe(card);
    observer.observe(area);
    return () => {
      map.off("move resize", position);
      observer.disconnect();
    };
  }, [map, item.lat, item.lon]);

  return (
    <div
      ref={cardRef}
      className="pointer-events-auto absolute max-h-full w-[300px] max-w-full overflow-y-auto rounded-card shadow-pop"
    >
      <Card className="p-4">
        <SelectedCard item={item} onClose={onClose} />
      </Card>
    </div>
  );
}

function NearbyList({
  items,
  onPick,
  loading,
}: {
  items: PublicMapItem[];
  onPick: (item: PublicMapItem) => void;
  loading: boolean;
}) {
  if (loading && items.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    );
  }
  if (items.length === 0)
    return <p className="py-3 text-[14px] text-muted">Рядом нет работ по проверенным заявкам.</p>;
  return (
    <ul className="flex flex-col">
      {items.map((item) => (
        <li key={item.number}>
          <button
            type="button"
            onClick={() => onPick(item)}
            className="flex w-full gap-3 rounded-[10px] border-t border-[#EEF1F5] px-2 py-2.5 text-left hover:bg-bg"
          >
            <span
              aria-hidden
              className="mt-1.5 h-2.5 w-2.5 flex-none rounded-full"
              style={{ backgroundColor: markerColor(item.status as StatusCode, true) ?? undefined }}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[15px] font-semibold text-ink">{item.title}</span>
              <span className="text-[14px] text-ink-2">{item.address}</span>
              <span className="mt-0.5 flex items-center gap-2">
                <StatusBadge status={item.status as StatusCode} verified size="sm" />
                <span className="text-[13px] text-muted">{since(item)}</span>
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function MapFallback() {
  return <div className="h-full w-full animate-pulse bg-map-land" aria-label="Загрузка карты" />;
}

/** «/» — карта работ по проверенным заявкам. `panel` — правая панель чат-бота. */
export function MapPage({ panel, title = "Карта работ" }: { panel?: ReactNode; title?: string }) {
  useDocumentTitle(title);
  const mobile = useIsMobile();
  const [leafletMap, setLeafletMap] = useState<LeafletMap | null>(null);
  const { data: categories } = useCategories();
  const [disabledCats, setDisabledCats] = useState<Set<string>>(new Set());
  const [showRequests, setShowRequests] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [flyTo, setFlyTo] = useState<{ lat: number; lon: number; zoom?: number; key: number } | null>(null);
  const [center, setCenter] = useState<[number, number]>([57.7677, 40.9264]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const debouncedCenter = useDebounced(center, 600);

  const enabledCodes = useMemo(
    () => (categories ?? []).map((c) => c.code).filter((code) => !disabledCats.has(code)),
    [categories, disabledCats],
  );
  const catsParam = categories && disabledCats.size > 0 ? enabledCodes.join(",") || "none" : undefined;
  const { data: mapData } = usePublicMap({ categories: catsParam });
  const { data: nearby, isLoading: nearbyLoading } = useNearby(
    {
      lat: debouncedCenter[0].toFixed(5),
      lon: debouncedCenter[1].toFixed(5),
      limit: 10,
      categories: catsParam,
    },
    showRequests,
  );
  const [showFleet, setShowFleet] = useState(false);
  const vehicles = useVehicles(true);
  const enabled = vehicles.data?.enabled === true && !vehicles.isError;
  const fleet = enabled && showFleet ? vehicles.data?.items : undefined;
  const fleetMarkers = useMemo<MapMarker[] | undefined>(
    () => fleet?.map((v) => ({
      id: v.id,
      lat: v.lat,
      lon: v.lon,
      color: VEHICLE_MARKER,
      shape: "square" as const,
      label: v.id + " · " + v.type + " · " + v.status,
    })),
    [fleet],
  );
  const current = fleet?.find((v) => v.id === selected);
  const vehicleFilter = (
    <Checkbox
      label={vehicles.isError ? "Техника · нет связи" : enabled
        ? "Техника · демо (" + (vehicles.data?.items.length ?? 0) + ")"
        : vehicles.isPending ? "Техника · загрузка" : "Уборочная техника · скоро"}
      disabled={!enabled}
      checked={enabled && showFleet}
      onChange={(e) => {
        const checked = e.target.checked;
        setShowFleet(checked);
        setSelected(null);
        setFiltersOpen(false);
        setSheetOpen(false);
        if (checked && vehicles.data?.items.length) {
          const points = vehicles.data.items.map((v): [number, number] => [v.lat, v.lon]);
          leafletMap?.fitBounds(points, {
            paddingTopLeft: mobile ? [32, 132] : [44, 44],
            paddingBottomRight: mobile ? [40, 155] : [74, 95],
            maxZoom: 15,
            animate: false,
          });
        }
      }}
    />
  );
  const vehicleCard = current && (
    <div className="pointer-events-auto max-w-[300px] rounded-[12px] bg-surface p-3 text-sm text-ink shadow-pop">
      <button type="button" className="float-right p-1" aria-label="Закрыть сведения о технике"
        onClick={() => setSelected(null)}><X className="h-5 w-5" /></button>
      <div className="text-xs text-muted">Эмуляция ГЛОНАСС · {current.id}</div>
      <strong className="block">{current.type}</strong>
      <div>{current.status}</div>
      <div className="mt-1 text-xs tabular-nums text-muted">
        {current.lat.toFixed(5)}, {current.lon.toFixed(5)} ·{" "}
        {new Date(current.updated_at).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow" })} МСК
      </div>
    </div>
  );

  const items = useMemo(() => (showRequests ? (mapData?.items ?? []) : []), [mapData, showRequests]);
  const markers: MapMarker[] = useMemo(
    () =>
      items.map((i) => ({
        id: i.number,
        lat: i.lat,
        lon: i.lon,
        color: markerColor(i.status as StatusCode, true) ?? "#5A7FA6",
        label: `${i.title}, ${i.address}`,
      })),
    [items],
  );
  const selectedItem = items.find((i) => i.number === selected) ?? null;
  const sheetRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !leafletMap || !selectedItem) return;
    leafletMap.panInside([selectedItem.lat, selectedItem.lon], {
      paddingBottomRight: [MARKER_CLEARANCE, sheet.offsetHeight + MARKER_CLEARANCE],
      paddingTopLeft: [MARKER_CLEARANCE, MARKER_CLEARANCE],
      animate: false,
    });
  }, [leafletMap, selectedItem]);

  // «Показать на карте» из личного кабинета: /?focus=2026-0147
  const [params] = useSearchParams();
  const focus = params.get("focus");
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || focused.current === focus) return;
    const item = mapData?.items.find((i) => i.number === focus);
    if (item) {
      focused.current = focus;
      setSelected(item.number);
      setFlyTo({ lat: item.lat, lon: item.lon, zoom: 16, key: Date.now() });
    }
  }, [focus, mapData]);
  const nearbyItems = showRequests ? (nearby?.items ?? []) : [];

  const toggleCat = (code: string) =>
    setDisabledCats((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  const pickItem = useCallback((item: PublicMapItem) => {
    setSelected(item.number);
    setFlyTo({ lat: item.lat, lon: item.lon, key: Date.now() });
  }, []);
  const pickAddress = (r: GeoResult) => setFlyTo({ lat: r.lat, lon: r.lon, zoom: 17, key: Date.now() });
  const onBounds = useCallback((_bbox: string, c: [number, number]) => setCenter(c), []);
  const vehicleLegend = {
    ...VEHICLE_LEGEND, disabled: !enabled, label: enabled ? "Техника · демо" : "Техника",
  };
  const legendItems = [...PUBLIC_LEGEND, vehicleLegend];

  const chips = (categories ?? []).map((c) => (
    <Chip key={c.code} selected={!disabledCats.has(c.code)} onClick={() => toggleCat(c.code)}>
      {c.name}
    </Chip>
  ));

  const map = (
    <Suspense fallback={<MapFallback />}>
      <MapView
        mapRef={setLeafletMap}
        markers={markers}
        fleet={fleetMarkers}
        selectedId={selected}
        onSelect={setSelected}
        onMapClick={() => setSelected(null)}
        onBoundsChange={onBounds}
        flyTo={flyTo}
        controls={mobile ? "locate" : "zoom"}
        controlsClassName={mobile ? "right-3 top-[45%]" : "right-4 top-4"}
        className="h-full w-full"
      />
    </Suspense>
  );

  return (
    <>
      {/* --- Компьютер и планшет -------------------------------------------------- */}
      {!mobile && (
        <div className="flex min-h-0 flex-1 gap-5 px-7 pb-7 pt-5">
          <aside
            aria-label="Фильтры и список работ"
            className="flex w-[320px] flex-none flex-col gap-4 lg:w-[340px]"
          >
            <Card className="flex flex-col gap-3.5 p-4">
              <AddressSearch onPick={pickAddress} />
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[13px] font-medium text-muted">Показывать на карте</legend>
                <Checkbox
                  label="Работы по заявкам"
                  checked={showRequests}
                  onChange={(e) => setShowRequests(e.target.checked)}
                />
                {vehicleFilter}
              </fieldset>
              <div className="flex flex-col gap-2">
                <span className="text-[13px] font-medium text-muted">Категории</span>
                <div className="flex flex-wrap gap-2">{chips}</div>
              </div>
            </Card>
            <Card className="flex min-h-0 flex-1 flex-col p-4">
              <div className="mb-1.5 flex items-baseline justify-between">
                <h2 className="text-[17px] font-semibold">Работы рядом</h2>
                {nearby && (
                  <span className="text-[13px] text-muted">обновлено в {formatTime(nearby.updated_at)}</span>
                )}
              </div>
              <div className="min-h-0 overflow-y-auto">
                <NearbyList items={nearbyItems} onPick={pickItem} loading={nearbyLoading} />
              </div>
            </Card>
          </aside>
          <section className="flex min-w-0 flex-1 overflow-hidden rounded-card border border-border">
            <div className="relative min-w-0 flex-1">
              {map}
              <div className="pointer-events-none absolute inset-4 z-[600] flex flex-col gap-3">
                {/* Справа оставляем место кнопкам масштаба, снизу — легенде. */}
                <div className="relative mr-14 min-h-0 flex-1">
                  {vehicleCard}
                  {selectedItem && leafletMap && (
                    <MarkerCard map={leafletMap} item={selectedItem} onClose={() => setSelected(null)} />
                  )}
                </div>
                <div className="pointer-events-auto self-start rounded-[12px] bg-surface/95 px-4 py-2.5 shadow-sm">
                  <Legend items={legendItems} note={fleet ? "Координаты техники имитируются" : MAP_NOTE} />
                </div>
              </div>
            </div>
            {panel}
          </section>
        </div>
      )}

      {/* --- Телефон ------------------------------------------------------------------ */}
      {mobile && (
        <div className="relative flex min-h-0 flex-1 flex-col" style={{ height: "calc(100dvh - 72px)" }}>
          <div className="z-[700] flex flex-col gap-3 bg-surface/0 px-3 pt-3">
            <div className="flex items-center justify-between rounded-[12px] bg-surface/95 px-1 py-1">
              <Link
                to="/"
                className="flex items-center gap-2.5 no-underline"
                aria-label="Дорожный Контроль — на главную"
              >
                <LogoMark />
                <span className="flex flex-col leading-tight">
                  <span className="text-[17px] font-bold text-ink">Дорожный Контроль</span>
                  <span className="text-[12px] text-muted">Кострома</span>
                </span>
              </Link>
              <div className="flex items-center gap-1">
                <NotificationsBell />
                <Link to="/how-it-works" aria-label="Как это работает" className="rounded-full p-2 text-ink">
                  <CircleHelp className="h-6 w-6" />
                </Link>
              </div>
            </div>
            <div className="flex gap-2">
              <AddressSearch
                onPick={pickAddress}
                hideLabel
                className="flex-1"
                inputClassName="bg-surface shadow-sm"
              />
              <button
                type="button"
                aria-label="Фильтры"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((o) => !o)}
                className="flex h-[46px] w-[46px] flex-none items-center justify-center rounded-[12px] border border-border-strong bg-surface text-ink shadow-sm"
              >
                <SlidersHorizontal className="h-5 w-5" />
              </button>
            </div>
            {filtersOpen && (
              <Card className="flex flex-col gap-2 p-3 shadow-pop">
                <Checkbox
                  label="Работы по заявкам"
                  checked={showRequests}
                  onChange={(e) => setShowRequests(e.target.checked)}
                />
                {vehicleFilter}
              </Card>
            )}
            <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 pb-1">{chips}</div>
          </div>
          <div className="absolute inset-0 z-0">{map}</div>
          <div
            ref={sheetRef}
            className="z-[700] mt-auto min-h-0 overflow-y-auto rounded-t-[18px] bg-surface px-4 pb-3 pt-2 shadow-sheet"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border-3" aria-hidden />
            {vehicleCard}
            {selectedItem && (
              <div className="mb-3">
                <SelectedCard item={selectedItem} onClose={() => setSelected(null)} />
              </div>
            )}
            <button
              type="button"
              aria-expanded={sheetOpen}
              onClick={() => setSheetOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-[12px] bg-bg px-4 py-3 text-[16px] font-semibold text-ink"
            >
              Работы рядом · {nearby?.total ?? 0}
              {sheetOpen ? <ChevronDown className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
            </button>
            {sheetOpen && (
              <div className="mt-2 max-h-[40vh] overflow-y-auto">
                <NearbyList
                  items={nearbyItems}
                  onPick={(item) => {
                    pickItem(item);
                    setSheetOpen(false);
                  }}
                  loading={nearbyLoading}
                />
              </div>
            )}
            <ul
              className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink"
              aria-label="Легенда карты"
            >
              {[
                ...PUBLIC_LEGEND.slice(1, 3),
                { ...PUBLIC_LEGEND[3]!, label: "Выполнена" },
                vehicleLegend,
              ].map((item) => (
                <li key={item.key} className="flex items-center gap-1.5">
                  <LegendMark item={item} />
                  {item.label}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

export default MapPage;
