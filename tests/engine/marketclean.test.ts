import { describe, expect, it } from "vitest";
import { cleanListings, isBundle, quantityFromTitle, qualityTier } from "@/engine/marketclean";
import type { MarketListing, PriceItem } from "@/contracts";

const panelSnap: PriceItem = { category: "panel_new_tier1", unit: "per_watt", lowPkr: 38, typicalPkr: 42, highPkr: 46 };
const l = (title: string, pricePkr?: number, specValue?: number, specUnit?: MarketListing["specUnit"]): MarketListing => ({ source: "daraz", title, pricePkr, specValue, specUnit, condition: "unknown" });
const opts = { category: "panel_new_tier1" as const, snapshot: panelSnap, targetSize: 585 };

describe("market listing clean-up", () => {
  it("drops other products that mention the search words", () => {
    const out = cleanListings([l("CONVERTER DC 24-100V TO 12V / 585W SOLAR PANEL TO 12V", 5999, 585, "W"), l("Luminey Solar Inverter PV8000 6KW", 148000, 6, "kW"), l("LONGi 585W Mono Solar Panel", 24799, 585, "W")], opts);
    expect(out.map((x) => x.title)).toEqual(["LONGi 585W Mono Solar Panel"]);
  });

  it("drops bundles, unpriced and implausible prices", () => {
    const out = cleanListings([l("Solar panel 585w + hybrid inverter + L2 stand", 225000, 585, "W"), l("585w Tier-1 Solar panels"), l("Jinko 585W panel", 900, 585, "W"), l("Jinko 585W panel", 23000, 585, "W")], opts);
    expect(out).toHaveLength(1);
    expect(out[0].unitPricePkr).toBe(23000);
  });

  it("prices multi-packs per item", () => {
    const [x] = cleanListings([l("2 Canadian Solar 585W Mono Solar Panel", 40500, 585, "W")], opts);
    expect(x).toMatchObject({ quantity: 2, unitPricePkr: 20250, qualityTier: 2 });
  });

  it("drops the wrong size", () => {
    expect(cleanListings([l("Longi Horizon Solar Panel 225Watt (pack of 2)", 25999, 225, "W")], opts)).toEqual([]);
  });

  it("reads quantities without confusing them with the spec", () => {
    expect(quantityFromTitle("2 Canadian Solar 585W")).toBe(2);
    expect(quantityFromTitle("Pack of 4 panels")).toBe(4);
    expect(quantityFromTitle("10 pcs 585w")).toBe(10);
    expect(quantityFromTitle("6kW hybrid inverter")).toBe(1);
    expect(quantityFromTitle("585 W Jinko")).toBe(1);
  });

  it("knows bundles and brands", () => {
    expect(isBundle("Hybrid inverter with 5kWh battery", "inverter_hybrid")).toBe(true);
    expect(isBundle("Hybrid inverter 6kW", "inverter_hybrid")).toBe(false);
    expect(qualityTier("LONGi Hi-MO 6")).toBe(2);
    expect(qualityTier("Inverex Nitrox")).toBe(1);
    expect(qualityTier("Solar plate 585w")).toBe(0);
  });
});
