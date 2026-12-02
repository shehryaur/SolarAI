import { describe, expect, it } from "vitest";
import type { Quote, SystemDesign } from "@/contracts";
import { auditQuote, parseQuoteTextBasic } from "@/engine/quote";
import { getPriceSnapshot } from "@/sources/market";

const snapshot = getPriceSnapshot();
const codes = (q: Quote, design?: SystemDesign) => auditQuote(q, { snapshot, design }).findings.map((f) => f.code);

const safeQuote = (): Quote => ({
  source: "installer_quote",
  items: [
    { kind: "panel", brand: "Jinko", quantity: 10, unitPricePkr: 585 * 42, spec: { watts: 585 } },
    { kind: "inverter", brand: "Solis", quantity: 1, totalPricePkr: 6 * 21000, spec: { kw: 6 } },
    { kind: "dc_cable", quantity: 40, totalPricePkr: 40 * 280, spec: { cableMm2: 6 } },
    { kind: "dc_breaker", quantity: 2, unitPricePkr: 1500, spec: { ratingA: 20 } },
    { kind: "spd", quantity: 1, totalPricePkr: 3000, spec: {} },
    { kind: "earthing", quantity: 1, totalPricePkr: 18000, spec: {} },
  ],
});

describe("auditQuote", () => {
  it("a complete, fairly priced quote has no critical findings", () => {
    const a = auditQuote(safeQuote(), { snapshot });
    expect(a.findings.filter((f) => f.severity === "critical")).toEqual([]);
    expect(a.safetyScore).toBeGreaterThanOrEqual(90);
  });
  it("flags missing SPD, DC breaker and earthing", () => {
    const q = safeQuote();
    q.items = q.items.filter((i) => !["spd", "dc_breaker", "earthing"].includes(i.kind));
    const c = codes(q);
    expect(c).toEqual(expect.arrayContaining(["MISSING_DC_SPD", "MISSING_DC_BREAKER", "MISSING_EARTHING"]));
    expect(auditQuote(q, { snapshot }).safetyScore).toBeLessThan(60);
  });
  it("flags DC cable under 4 mm²", () => {
    const q = safeQuote();
    q.items.find((i) => i.kind === "dc_cable")!.spec.cableMm2 = 2.5;
    expect(codes(q)).toContain("CABLE_UNDERSIZED");
  });
  it("flags panels below 70% of the Tier-1 floor as likely B-grade", () => {
    const floor = snapshot.items.find((i) => i.category === "panel_new_tier1")!.lowPkr;
    const q = safeQuote();
    q.items[0].unitPricePkr = Math.floor(585 * floor * 0.6);
    expect(codes(q)).toContain("PRICE_TOO_LOW_BGRADE");
  });
  it("flags quote vs design mismatch", () => {
    const design: SystemDesign = { pvKw: 3, panelWatt: 615, panelCount: 5, inverterKw: 3, inverterType: "hybrid", batteryChemistry: "lithium", batteryKwhNominal: 5.12, batteryKwhUsable: 4.6, tiltDeg: 25, azimuthDeg: 180 };
    const a = auditQuote(safeQuote(), { snapshot, design });
    expect(a.matchesDesign).toBe(false);
    expect(a.findings.map((f) => f.code)).toContain("DESIGN_PV_MISMATCH");
  });
  it("score stays within 0–100 even with every problem at once", () => {
    const q: Quote = { source: "fb_marketplace_paste", rawText: "advance token easypaisa", items: [{ kind: "panel", quantity: 40, unitPricePkr: 100, spec: { watts: 550 } }, { kind: "dc_cable", quantity: 1, spec: { cableMm2: 1 } }] };
    const s = auditQuote(q, { snapshot }).safetyScore;
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThanOrEqual(100);
  });
});

describe("parseQuoteTextBasic", () => {
  it('"10 Longi 550W panels, 1.5 lac" → 10 × 550 W, Rs 150,000, not overpriced per panel', () => {
    const q = parseQuoteTextBasic("Used 10 Longi 550W panels, 1.5 lac only, Lahore", "fb_marketplace_paste");
    const p = q.items.find((i) => i.kind === "panel")!;
    expect(p.quantity).toBe(10);
    expect(p.spec.watts).toBe(550);
    expect(q.totalPkr).toBe(150000);
    const a = auditQuote(q, { snapshot });
    expect(a.price.verdict).not.toBe("overpriced");
    expect(a.price.marketHighPkr!).toBeGreaterThan(100000); // range covers 5.5 kW, not one panel
  });
  it("FB Marketplace advance-payment ad is flagged", () => {
    const q = parseQuoteTextBasic("Jinko 585W A grade panels 20 pcs, 25 per watt, send advance on Easypaisa to book", "fb_marketplace_paste");
    expect(codes(q)).toContain("MARKETPLACE_ADVANCE_PAYMENT_RISK");
  });
  it("installer quote text with @ Rs/W and multiple lines", () => {
    const q = parseQuoteTextBasic("18 x 585W Jinko Tiger Neo @ Rs 41/W\n10kW Solis On-Grid Inverter — Rs 215,000\nDC Cable 4mm (60m) — Rs 12,600\nTOTAL: Rs 851,000", "installer_quote");
    const p = q.items.find((i) => i.kind === "panel")!;
    expect(p.quantity).toBe(18);
    expect(p.spec.watts).toBe(585);
    expect(q.items.some((i) => i.kind === "inverter")).toBe(true);
    expect(q.totalPkr).toBe(851000);
  });
  it("never throws on junk input", () => {
    for (const t of ["", "   ", "🌞🌞🌞", "lac lac lac", "Rs", "9".repeat(5000), "x".repeat(8000)]) {
      expect(() => auditQuote(parseQuoteTextBasic(t), { snapshot })).not.toThrow();
    }
  });
});
