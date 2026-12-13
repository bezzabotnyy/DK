import "leaflet/dist/leaflet.css";

import L from "leaflet";
import { AlertTriangle, ArrowLeft, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, useMap, useMapEvents } from "react-leaflet";

import { api } from "../../api/client";
import type { GeoResult } from "../../api/types";
import { COLORS } from "../../lib/status";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { AddressSearch } from "./AddressSearch";
import { KOSTROMA_BOUNDS, KOSTROMA_CENTER, MapTiles, ZoomControls } from "./MapView";

export const pinIcon = L.divIcon({
  className: "dk-marker",
  iconSize: [32, 40],
  iconAnchor: [16, 38],
  html: `<svg width="32" height="40" viewBox="0 0 32 40" aria-hidden="true"><path d="M16 39C16 39 30 24.5 30 15A14 14 0 0 0 2 15C2 24.5 16 39 16 39Z" fill="${COLORS.primary}" stroke="#fff" stroke-width="2"/><circle cx="16" cy="15" r="5.5" fill="#fff"/></svg>`,
});

export interface PickedLocation {
  lat: number;
  lon: number;
  address: string;
  note: string;
  source: "gps" | "map" | "search";
  inCity: boolean;
  approximate: boolean;
}

function ClickToMove({ onMove }: { onMove: (lat: number, lon: number) => void }) {
  useMapEvents({ click: (e) => onMove(e.latlng.lat, e.latlng.lng) });
  return null;
}

function Recenter({ lat, lon, token }: { lat: number; lon: number; token: number }) {
  const map = useMap();
  useEffect(() => {
    if (token) map.flyTo([lat, lon], Math.max(map.getZoom(), 17), { duration: 0.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  return null;
}

/** Уточнение места: перетаскиваемый маркер, поиск адреса и поле «уточнение места». */
export default function LocationPicker({
  initial,
  onDone,
  onCancel,
}: {
  initial: PickedLocation | null;
  onDone: (location: PickedLocation) => void;
  onCancel: () => void;
}) {
  const [point, setPoint] = useState<{ lat: number; lon: number }>(
    initial ? { lat: initial.lat, lon: initial.lon } : { lat: KOSTROMA_CENTER[0], lon: KOSTROMA_CENTER[1] },
  );
  const [geo, setGeo] = useState<GeoResult | null>(
    initial
      ? {
          label: initial.address,
          lat: initial.lat,
          lon: initial.lon,
          road: null,
          house_number: null,
          source: "nominatim",
          approximate: initial.approximate,
          in_city: initial.inCity,
        }
      : null,
  );
  const [source, setSource] = useState<PickedLocation["source"]>(initial?.source ?? "map");
  const [note, setNote] = useState(initial?.note ?? "");
  const [loading, setLoading] = useState(!initial);
  const [manualAddress, setManualAddress] = useState<string | null>(null);
  const revision = useRef(0);
  const [flyToken, setFlyToken] = useState(0);
  const markerRef = useRef<L.Marker>(null);
  const bounds = useMemo(() => L.latLngBounds(KOSTROMA_BOUNDS), []);

  const resolve = useCallback(async (lat: number, lon: number) => {
    const ticket = ++revision.current;
    setLoading(true);
    setGeo(null);
    setManualAddress(null);
    try {
      const result = await api<GeoResult>("/geo/reverse", { query: { lat: lat.toFixed(6), lon: lon.toFixed(6) } });
      if (ticket === revision.current) setGeo(result);
    } catch {
      // При недоступном геокодере адрес можно ввести вручную.
    } finally {
      if (ticket === revision.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initial) void resolve(point.lat, point.lon);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const move = (lat: number, lon: number) => {
    setPoint({ lat, lon });
    setSource("map");
    void resolve(lat, lon);
  };

  const address = geo?.label ?? `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`;

  return (
    <div
      className="fixed inset-0 z-[2200] flex flex-col bg-surface"
      role="dialog"
      aria-modal="true"
      aria-label="Уточнить место на карте"
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full p-2 text-ink hover:bg-bg-2"
          aria-label="Назад"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="text-[16px] font-semibold text-ink">Уточнить место на карте</div>
      </div>
      <div className="border-b border-border p-3">
        <AddressSearch
          hideLabel
          label="Найти адрес"
          placeholder="Найти адрес: улица, дом"
          onPick={(item) => {
            ++revision.current;
            setLoading(false);
            setManualAddress(null);
            setPoint({ lat: item.lat, lon: item.lon });
            setGeo(item);
            setSource("search");
            setFlyToken((t) => t + 1);
          }}
        />
      </div>
      <div className="relative min-h-0 flex-1">
        <MapContainer
          center={[point.lat, point.lon]}
          zoom={initial ? 17 : 14}
          minZoom={11}
          maxBounds={bounds}
          zoomControl={false}
          className="h-full w-full"
          style={{ background: COLORS["map-land"] }}
        >
          <MapTiles maxZoom={19} />
          <Marker
            ref={markerRef}
            position={[point.lat, point.lon]}
            icon={pinIcon}
            draggable
            keyboard
            title="Место проблемы — перетащите маркер"
            eventHandlers={{
              dragend: () => {
                const ll = markerRef.current?.getLatLng();
                if (ll) move(ll.lat, ll.lng);
              },
            }}
          />
          <ClickToMove onMove={move} />
          <Recenter lat={point.lat} lon={point.lon} token={flyToken} />
          <div className="pointer-events-none absolute right-3 top-3 z-[500]">
            <ZoomControls />
          </div>
        </MapContainer>
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[500] max-w-[70%] rounded-[10px] bg-surface/95 px-3 py-2 text-[13px] text-ink-2 shadow-sm">
          Перетащите маркер или нажмите на карту
        </div>
      </div>
      <div className="flex flex-col gap-3 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start gap-2 text-[15px] font-semibold text-ink" aria-live="polite">
          {loading ? <Loader2 className="mt-1 h-4 w-4 animate-spin text-muted" aria-hidden /> : null}
          <span>{loading ? "Определяем адрес…" : geo?.approximate || !geo ? "Адрес приблизительный. Проверьте улицу или введите адрес вручную." : "Проверьте адрес выбранной точки"}</span>
        </div>
        <label>Адрес выбранной точки
          <Input maxLength={300} disabled={loading} value={manualAddress ?? address} onChange={(e) => setManualAddress(e.target.value)} />
        </label>
        {geo && !geo.in_city && (
          <div className="flex items-start gap-2 rounded-[10px] bg-danger-tint px-3 py-2 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
            Точка за пределами Костромы. Заявку можно отправить, но менеджер может её отклонить.
          </div>
        )}
        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-muted">
          Уточнение места (необязательно)
          <Input
            value={note}
            maxLength={300}
            placeholder="например, у остановки «Площадь Мира»"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <Button
          size="lg"
          block
          disabled={loading || !(manualAddress ?? address).trim()}
          onClick={() =>
            onDone({
              lat: point.lat,
              lon: point.lon,
              address: (manualAddress ?? address).trim(),
              note: note.trim(),
              source,
              inCity: geo?.in_city ?? true,
              approximate: geo?.approximate ?? true,
            })
          }
        >
          Готово
        </Button>
      </div>
    </div>
  );
}
