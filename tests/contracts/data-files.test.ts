import { describe, expect, it } from "vitest";
import { ApplianceCategory, PriceCategory, PriceSnapshot, TariffCategory } from "@/contracts";
import prices from "@data/prices-snapshot.json";
import appliances from "@data/appliances.json";
import tariffs from "@data/tariffs-2026.json";

describe("data files match contracts", () => {
  it("prices snapshot parses and covers every PriceCategory", () => {
    const snap = PriceSnapshot.parse(prices);
    const cats = new Set(snap.items.map((i) => i.category));
    for (const c of PriceCategory.options) expect(cats, c).toContain(c);
    for (const i of snap.items) expect(i.lowPkr <= i.typicalPkr && i.typicalPkr <= i.highPkr, i.category).toBe(true);
  });

  it("appliance table covers every ApplianceCategory with sane watt ranges", () => {
    const items = appliances.items as Record<string, { wattsMin: number; watts: number; wattsMax: number; swapTo?: string }>;
    for (const c of ApplianceCategory.options) {
      const a = items[c];
      expect(a, c).toBeDefined();
      expect(a.wattsMin <= a.watts && a.watts <= a.wattsMax, c).toBe(true);
      if (a.swapTo) expect(ApplianceCategory.options, `${c}.swapTo`).toContain(a.swapTo);
    }
  });

  it("tariff table covers every known TariffCategory and NEPRA 2026 constants", () => {
    const cats = tariffs.residential.categories as Record<string, unknown>;
    for (const c of TariffCategory.options.filter((c) => c !== "unknown")) expect(cats[c], c).toBeDefined();
    expect(tariffs.netBilling.naeppPkrPerKwh).toBe(8.13);
    expect(tariffs.netBilling.napppLegacyPkrPerKwh).toBe(25.32);
  });
});

import { AuditInput } from "@/contracts";
describe("AuditInput", () => {
  it("does not inject Site defaults into a partial site", () => {
    const i = AuditInput.parse({});
    expect(i.site).toEqual({});
    expect(AuditInput.parse({ site: { panelTiltDeg: 22 } }).site).toEqual({ panelTiltDeg: 22 });
  });
});
