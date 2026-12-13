import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import { customRangeNotice, useArmFilters } from "./filters";

function at(route: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
  );
  return renderHook(() => useArmFilters(), { wrapper });
}

describe("Фильтры реестра: свой интервал", () => {
  it("без дат не отправляет period=custom — иначе «все заявки» выглядят как результат фильтра", () => {
    const { result } = at("/arm/requests?period=custom");
    expect(result.current.query.period).toBeUndefined();
    expect(result.current.query.from).toBeUndefined();
    expect(result.current.query.to).toBeUndefined();
    expect(customRangeNotice(result.current.filters)).toMatch(/обе даты/);
  });

  it("перевёрнутый интервал не применяется и объясняется", () => {
    const { result } = at("/arm/requests?period=custom&from=2026-12-05&to=2026-12-01");
    expect(result.current.query.period).toBeUndefined();
    expect(customRangeNotice(result.current.filters)).toMatch(/позже/);
  });

  it("заданный интервал уходит в API как есть", () => {
    const { result } = at("/arm/requests?period=custom&from=2026-12-01&to=2026-12-05");
    expect(result.current.query).toMatchObject({
      period: "custom",
      from: "2026-12-01",
      to: "2026-12-05",
    });
    expect(customRangeNotice(result.current.filters)).toBeNull();
  });

  it("«за всё время» превращается в отсутствие периода", () => {
    const { result } = at("/arm/requests?period=all");
    expect(result.current.query.period).toBeUndefined();
  });
});
