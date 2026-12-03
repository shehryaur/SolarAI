import { describe, expect, it } from "vitest";
import { getDemoProfile } from "@/agent/demo";
import { buildLoadProfile, estimateAppliancesFromBill } from "@/engine";
import type { Bill } from "@/contracts";

const base = getDemoProfile("islamabad_home")!.bill;
const count = (items: ReturnType<typeof estimateAppliancesFromBill>, c: string) => items.find((a) => a.category === c)?.quantity ?? 0;

describe("estimateAppliancesFromBill", () => {
  it("marks every item as an estimate", () => {
    const items = estimateAppliancesFromBill(base);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((a) => a.estimated && !a.confirmedByUser)).toBe(true);
  });

  it("finds ACs in a home with a big summer peak, none in a small one", () => {
    const big = estimateAppliancesFromBill(getDemoProfile("lahore_3phase")!.bill); // ~1,150 units in July
    expect(count(big, "ac_1_5ton_non_inverter")).toBeGreaterThanOrEqual(2);
    const small: Bill = { ...base, currentUnits: 180, history: base.history.map((h) => ({ ...h, units: 180 })) };
    expect(count(estimateAppliancesFromBill(small), "ac_1_5ton_non_inverter")).toBe(0);
  });

  it("does not invent ACs from a winter-only bill", () => {
    const winter: Bill = { ...base, billingMonth: "2026-01", currentUnits: 900, history: [] };
    expect(count(estimateAppliancesFromBill(winter), "ac_1_5ton_non_inverter")).toBe(0);
  });

  it("gives a real peak and outage load instead of the 1 kW floor", () => {
    const items = estimateAppliancesFromBill(getDemoProfile("lahore_3phase")!.bill);
    const load = buildLoadProfile({ appliances: items, bill: getDemoProfile("lahore_3phase")!.bill, loadSheddingHoursPerDay: 4 });
    expect(load.peakDemandKw).toBeGreaterThan(2);
    expect(load.essentialKwhPerOutage).toBeGreaterThan(0);
    expect(load.monthlyKwhSource).toBe("bill"); // bill units still drive the totals
  });
});
