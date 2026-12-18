import { describe, expect, it } from "vitest";

import type { Vehicle } from "../../api/types";
import { distanceM, formatDistance, nearestByContractor, VEHICLE_ID_PREFIX, vehicleMarkers } from "./fleet";

const dorservis = { id: "c1", name: "МУП «Дорсервис»" };
const sever = { id: "c2", name: "ООО «СеверДорСтрой»" };

function vehicle(code: string, lat: number, lon: number, contractor: Vehicle["contractor"]): Vehicle {
  return {
    id: code,
    code,
    kind: "Снегоуборочная машина",
    status: "В работе",
    lat,
    lon,
    updated_at: "2026-12-18T09:00:00Z",
    contractor,
  };
}

describe("техника рядом с заявкой", () => {
  const point = { lat: 57.7677, lon: 40.9264 };

  it("берёт ближайшую машину каждой организации и сортирует по расстоянию", () => {
    const items = [
      vehicle("ДС-01", 57.78, 40.95, dorservis),
      vehicle("ДС-02", 57.768, 40.927, dorservis),
      vehicle("СД-01", 57.77, 40.93, sever),
      vehicle("БЕЗ-1", 57.7677, 40.9264, null),
    ];
    const ranked = nearestByContractor(items, point.lat, point.lon);
    expect(ranked.map((r) => [r.contractor.name, r.vehicle.code])).toEqual([
      ["МУП «Дорсервис»", "ДС-02"],
      ["ООО «СеверДорСтрой»", "СД-01"],
    ]);
    expect(ranked[0]!.distance).toBeLessThan(ranked[1]!.distance);
  });

  it("считает расстояние в метрах и подписывает по-русски", () => {
    // 0,01° широты ≈ 1,1 км
    expect(distanceM(57.76, 40.93, 57.77, 40.93)).toBeGreaterThan(1100);
    expect(distanceM(57.76, 40.93, 57.77, 40.93)).toBeLessThan(1120);
    expect(formatDistance(3)).toBe("10 м");
    expect(formatDistance(347)).toBe("350 м");
    expect(formatDistance(1234)).toBe("1,2 км");
  });

  it("рисует технику квадратами с отдельным префиксом id", () => {
    const [marker] = vehicleMarkers([vehicle("ДС-01", 57.78, 40.95, dorservis)]);
    expect(marker).toMatchObject({ id: `${VEHICLE_ID_PREFIX}ДС-01`, shape: "square" });
    expect(marker!.label).toBe("ДС-01 · Снегоуборочная машина · МУП «Дорсервис»");
  });
});
