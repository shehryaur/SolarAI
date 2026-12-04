import { describe, expect, it } from "vitest";
import { getDemoProfile } from "@/agent/demo";
import { peakWindowFor, summarizeBill } from "@/engine/billsummary";
import { BillSummary, type Bill } from "@/contracts";

const lahore = getDemoProfile("lahore_3phase")!.bill;
const isl = getDemoProfile("islamabad_home")!.bill;

describe("bill summary", () => {
  it("reads units, heaviest and lightest months, and is a valid contract", () => {
    const s = summarizeBill(lahore, { hasSolar: false, monthIndex: 11 });
    expect(BillSummary.safeParse(s).success).toBe(true);
    expect(s.units).toBe(lahore.currentUnits);
    expect(s.highest.units).toBe(Math.max(...s.months.map((m) => m.units)));
    expect(s.lowest.units).toBe(Math.min(...s.months.filter((m) => m.units > 0).map((m) => m.units)));
    expect(s.summerToWinter).toBeGreaterThan(2); // big AC summer
    expect(s.tips.length).toBeGreaterThan(0);
    expect(s.tips.every((t) => t.en.length <= 120)).toBe(true);
  });

  it("finds the slab cliff on whole-slab billing", () => {
    const b: Bill = { ...isl, tariffCategory: "residential_unprotected", currentUnits: 215 };
    const s = summarizeBill(b, { hasSolar: false, monthIndex: 0 });
    expect(s.slab).toMatchObject({ unitsToCut: 15 });
    expect(s.slab!.lowerRatePkr!).toBeLessThan(s.slab!.ratePkr);
    expect(s.slab!.savePkr!).toBeGreaterThan(0);
    expect(s.tips[0].en).toMatch(/15 fewer units/);
  });

  it("uses the peak/off-peak split only when the bill prints it", () => {
    expect(summarizeBill(isl, { hasSolar: true, monthIndex: 6 }).tou).toBeUndefined();
    const tou = summarizeBill({ ...isl, peakUnits: 90, offPeakUnits: 210 }, { hasSolar: false, monthIndex: 6 });
    expect(tou.tou?.peakShare).toBe(0.3);
    expect(tou.tips.some((t) => /peak rate/.test(t.en))).toBe(true);
  });

  it("says when to run heavy loads and when not to", () => {
    expect(summarizeBill(isl, { hasSolar: true, monthIndex: 6 }).best.en).toMatch(/solar/);
    expect(peakWindowFor(6)).toBe("19:00–23:00");
    expect(peakWindowFor(0)).toBe("17:00–21:00");
    expect(summarizeBill(isl, { hasSolar: false, monthIndex: 0 }).avoid.en).toContain("17:00–21:00");
  });
});
