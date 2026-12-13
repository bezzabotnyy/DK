import "leaflet/dist/leaflet.css";

import { MapContainer, Marker } from "react-leaflet";

import { cn } from "../../lib/hooks";
import { COLORS } from "../../lib/status";
import { pinIcon } from "./LocationPicker";
import { MapTiles } from "./MapView";

/** Небольшая неинтерактивная карта с маркером (карточка АРМ, чат-бот). */
export default function MiniMap({
  lat,
  lon,
  zoom = 16,
  className,
  label = "Место на карте",
}: {
  lat: number;
  lon: number;
  zoom?: number;
  className?: string;
  label?: string;
}) {
  return (
    <div className={cn("overflow-hidden", className)} role="img" aria-label={label}>
      <MapContainer
        key={`${lat.toFixed(5)},${lon.toFixed(5)}`}
        center={[lat, lon]}
        zoom={zoom}
        zoomControl={false}
        dragging={false}
        scrollWheelZoom={false}
        doubleClickZoom={false}
        touchZoom={false}
        boxZoom={false}
        keyboard={false}
        attributionControl
        className="h-full w-full"
        style={{ background: COLORS["map-land"] }}
      >
        <MapTiles />
        <Marker position={[lat, lon]} icon={pinIcon} interactive={false} />
      </MapContainer>
    </div>
  );
}
