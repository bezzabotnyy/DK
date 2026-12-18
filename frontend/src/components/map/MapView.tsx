// Этот модуль и всё, что тянет Leaflet, загружаются отдельным чанком (React.lazy).
import "leaflet/dist/leaflet.css";

import L from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import { LocateFixed, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { MapContainer, Marker, TileLayer, Tooltip, useMap } from "react-leaflet";

import { cn } from "../../lib/hooks";
import { COLORS } from "../../lib/status";

export const KOSTROMA_CENTER: [number, number] = [57.7677, 40.9264];
export const KOSTROMA_BOUNDS: [[number, number], [number, number]] = [
  [57.62, 40.68],
  [57.92, 41.22],
];
export const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

export function MapTiles({ maxZoom = 18 }: { maxZoom?: number }) {
  const [unavailable, setUnavailable] = useState(false);
  const map = useMap();
  useEffect(() => {
    // Подпись «Leaflet» лицензия библиотеки не требует — убираем. «© OpenStreetMap» оставляем:
    // её требуют лицензия данных OSM (ODbL) и правила tile.openstreetmap.org.
    map.attributionControl?.setPrefix(false);
  }, [map]);
  return (
    <>
      <TileLayer
        url={OSM_TILES}
        attribution={OSM_ATTRIBUTION}
        maxZoom={maxZoom}
        eventHandlers={{
          tileerror: () => setUnavailable(true),
          load: (event) => {
            const tiles = (event.target as L.TileLayer)
              .getContainer()
              ?.querySelectorAll<HTMLImageElement>("img");
            if (tiles?.length) setUnavailable(Array.from(tiles).every((tile) => tile.naturalWidth === 0));
          },
        }}
      />
      {unavailable && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-5 left-2 z-[500] rounded bg-surface px-2 py-1 text-xs text-ink"
        >
          Подложка карты недоступна
        </div>
      )}
    </>
  );
}

function makePinIcon(color: string, scale = 1): L.DivIcon {
  const w = Math.round(32 * scale);
  const h = Math.round(40 * scale);
  return L.divIcon({
    className: "dk-marker",
    iconSize: [w, h],
    iconAnchor: [w / 2, h - 2 * scale],
    html: `<svg width="${w}" height="${h}" viewBox="0 0 32 40" aria-hidden="true"><path d="M16 39C16 39 30 24.5 30 15A14 14 0 0 0 2 15C2 24.5 16 39 16 39Z" fill="${color}" stroke="#fff" stroke-width="2"/><circle cx="16" cy="15" r="5.5" fill="#fff"/></svg>`,
  });
}

/** Булавка «место заявки» (выбор места в боте, мини-карты АРМ). */
export const pinIcon = makePinIcon(COLORS.primary);
/** Место заявки среди техники: крупнее и другого цвета, чем синие маркеры машин. */
const requestPinIcon = makePinIcon(COLORS.danger, 1.2);

export interface MapMarker {
  id: string;
  lat: number;
  lon: number;
  color: string;
  shape?: "dot" | "square";
  label: string;
}

function markerIcon(m: MapMarker, selected: boolean): L.DivIcon {
  if (m.shape === "square") {
    const box = selected ? 32 : 24;
    const glyph = selected ? 18 : 14;
    const shadow = selected
      ? `0 0 0 6px ${m.color}33,0 2px 6px rgba(15,27,45,.35)`
      : "0 1px 4px rgba(15,27,45,.3)";
    const html = `<span style="display:flex;align-items:center;justify-content:center;width:${box}px;height:${box}px;border-radius:${selected ? 8 : 6}px;background:${m.color};border:2px solid #fff;box-shadow:${shadow}"><svg width="${glyph}" height="${glyph}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4"><rect x="2" y="7" width="13" height="9" rx="1"/><path d="M15 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg></span>`;
    return L.divIcon({
      html,
      className: "dk-marker",
      iconSize: [box, box],
      iconAnchor: [box / 2, box / 2],
    });
  }
  const size = selected ? 30 : 18;
  const halo = selected
    ? `box-shadow:0 0 0 8px ${m.color}33,0 2px 6px rgba(15,27,45,.35);`
    : "box-shadow:0 1px 4px rgba(15,27,45,.35);";
  const html = `<span style="display:block;width:${size}px;height:${size}px;border-radius:50%;background:${m.color};border:${selected ? 4 : 3}px solid #fff;${halo}"></span>`;
  return L.divIcon({
    html,
    className: "dk-marker",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function clusterIcon(cluster: { getChildCount(): number }): L.DivIcon {
  const n = cluster.getChildCount();
  const size = n < 10 ? 34 : n < 50 ? 40 : 46;
  return L.divIcon({
    html: `<span style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;border-radius:50%;background:${COLORS.primary};color:#fff;font-weight:700;font-size:13px;border:3px solid #fff;box-shadow:0 2px 6px rgba(15,27,45,.3)">${n}</span>`,
    className: "dk-cluster",
    iconSize: [size, size],
  });
}

/** Маркеры с кластеризацией при большом числе точек. Выбранный маркер крупнее, с ореолом. */
function MarkersLayer({
  markers,
  selectedId,
  onSelect,
  cluster,
}: {
  markers: MapMarker[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  cluster: boolean;
}) {
  const map = useMap();
  const groupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const group: L.LayerGroup = cluster
      ? (new MarkerClusterGroup({
          showCoverageOnHover: false,
          maxClusterRadius: 45,
          disableClusteringAtZoom: 16,
          iconCreateFunction: clusterIcon,
        }) as unknown as L.LayerGroup)
      : L.layerGroup();
    group.addTo(map);
    groupRef.current = group;
    return () => {
      group.remove();
      groupRef.current = null;
    };
  }, [map, cluster]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();
    for (const m of markers) {
      const selected = m.id === selectedId;
      const marker = L.marker([m.lat, m.lon], {
        icon: markerIcon(m, selected),
        title: m.label,
        alt: m.label,
        keyboard: true,
        zIndexOffset: selected ? 1000 : 0,
        riseOnHover: true,
      });
      marker.on("click", () => onSelectRef.current?.(m.id));
      marker.on("keypress", (e: L.LeafletKeyboardEvent) => {
        if (e.originalEvent.key === "Enter") onSelectRef.current?.(m.id);
      });
      group.addLayer(marker);
    }
  }, [markers, selectedId]);

  return null;
}

function FlyTo({ target }: { target?: { lat: number; lon: number; zoom?: number; key: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (target)
      map.flyTo([target.lat, target.lon], target.zoom ?? Math.max(map.getZoom(), 16), { duration: 0.6 });
  }, [map, target]);
  return null;
}

function BoundsReporter({ onChange }: { onChange?: (bbox: string, center: [number, number]) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!onChange) return;
    const report = () => {
      const c = map.getCenter();
      onChange(map.getBounds().toBBoxString(), [c.lat, c.lng]);
    };
    report();
    map.on("moveend", report);
    return () => {
      map.off("moveend", report);
    };
  }, [map, onChange]);
  return null;
}

/** Leaflet считает размер карты один раз — пересчитываем при любом изменении контейнера. */
function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);
  return null;
}

export function ZoomControls({ className, onLocate }: { className?: string; onLocate?: () => void }) {
  const map = useMap();
  const btn =
    "flex h-11 w-11 items-center justify-center rounded-[10px] border border-border bg-surface text-ink shadow-sm hover:bg-bg";
  return (
    <div className={cn("pointer-events-auto flex flex-col gap-2", className)}>
      <button type="button" className={btn} aria-label="Приблизить" onClick={() => map.zoomIn()}>
        <Plus className="h-5 w-5" />
      </button>
      <button type="button" className={btn} aria-label="Отдалить" onClick={() => map.zoomOut()}>
        <Minus className="h-5 w-5" />
      </button>
      {onLocate && (
        <button type="button" className={btn} aria-label="Моё местоположение" onClick={onLocate}>
          <LocateFixed className="h-5 w-5 text-primary" />
        </button>
      )}
    </div>
  );
}

/** Показать «моё местоположение» на карте. */
export function useLocate() {
  const map = useMap();
  return () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => map.flyTo([pos.coords.latitude, pos.coords.longitude], 16),
      () => undefined,
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };
}

function MapControls({ mode, className }: { mode: "zoom" | "locate" | "zoom-locate"; className?: string }) {
  const locate = useLocate();
  if (mode === "locate") {
    return (
      <div className={cn("pointer-events-none absolute z-[500]", className)}>
        <button
          type="button"
          aria-label="Моё местоположение"
          onClick={locate}
          className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-[12px] border border-border bg-surface text-primary shadow-sm"
        >
          <LocateFixed className="h-5 w-5" />
        </button>
      </div>
    );
  }
  return (
    <div className={cn("pointer-events-none absolute z-[500]", className)}>
      <ZoomControls onLocate={mode === "zoom-locate" ? locate : undefined} />
    </div>
  );
}

export interface MapViewProps {
  mapRef?: Ref<L.Map>;
  markers: MapMarker[];
  /** Уборочная техника: отдельный слой без кластеров. */
  fleet?: MapMarker[];
  /**
   * Булавка места заявки поверх остальных маркеров. `accent` — красная и крупнее
   * (на карте с техникой), `caption` — постоянная подпись над булавкой.
   */
  pin?: { lat: number; lon: number; label: string; caption?: string; accent?: boolean } | null;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onMapClick?: () => void;
  center?: [number, number];
  zoom?: number;
  cluster?: boolean;
  className?: string;
  flyTo?: { lat: number; lon: number; zoom?: number; key: number } | null;
  onBoundsChange?: (bbox: string, center: [number, number]) => void;
  controls?: "zoom" | "locate" | "zoom-locate" | "none";
  controlsClassName?: string;
  label?: string;
}

export default function MapView({
  mapRef,
  markers,
  fleet,
  pin,
  selectedId,
  onSelect,
  onMapClick,
  center = KOSTROMA_CENTER,
  zoom = 14,
  cluster = true,
  className,
  flyTo,
  onBoundsChange,
  controls = "zoom",
  controlsClassName = "right-4 top-4",
  label = "Карта работ",
}: MapViewProps) {
  const bounds = useMemo(() => L.latLngBounds(KOSTROMA_BOUNDS), []);
  return (
    <div className={cn("relative overflow-hidden bg-map-land", className)} role="region" aria-label={label}>
      <MapContainer
        ref={mapRef}
        center={center}
        zoom={zoom}
        minZoom={11}
        maxZoom={19}
        maxBounds={bounds}
        maxBoundsViscosity={0.8}
        zoomControl={false}
        attributionControl
        className="h-full w-full"
        style={{ background: COLORS["map-land"] }}
      >
        <MapTiles maxZoom={19} />
        <MarkersLayer markers={markers} selectedId={selectedId} onSelect={onSelect} cluster={cluster} />
        {fleet && (
          <MarkersLayer markers={fleet} selectedId={selectedId} onSelect={onSelect} cluster={false} />
        )}
        {pin && (
          <Marker
            position={[pin.lat, pin.lon]}
            icon={pin.accent ? requestPinIcon : pinIcon}
            title={pin.label}
            alt={pin.label}
            interactive={false}
            zIndexOffset={2000}
          >
            {pin.caption && (
              <Tooltip
                permanent
                direction="top"
                offset={[0, pin.accent ? -46 : -38]}
                className="dk-pin-caption"
              >
                {pin.caption}
              </Tooltip>
            )}
          </Marker>
        )}
        <FlyTo target={flyTo} />
        <AutoResize />
        <BoundsReporter onChange={onBoundsChange} />
        {onMapClick && <MapClick onClick={onMapClick} />}
        {controls !== "none" && <MapControls mode={controls} className={controlsClassName} />}
      </MapContainer>
    </div>
  );
}

function MapClick({ onClick }: { onClick: () => void }) {
  const map = useMap();
  useEffect(() => {
    const handleClick = (event: L.LeafletMouseEvent) => {
      const target = event.originalEvent.target;
      if (target instanceof Element && target.closest("button")) return;
      onClick();
    };
    map.on("click", handleClick);
    return () => {
      map.off("click", handleClick);
    };
  }, [map, onClick]);
  return null;
}
