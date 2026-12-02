import { describe, expect, it } from "vitest";
import { getDemoProfile } from "@/agent/demo";
import {
  buildLoadProfile, checkBill, checkRules, DEFAULT_PRICES, essentialKw, findSwaps, monthlyBill,
  ruleContextFromBill, runScenarios, type ScenarioRun,
} from "@/engine";

function run(id: string): ScenarioRun & { load: ReturnType<typeof buildLoadProfile> } {
  const d = getDemoProfile(id)!;
  const load = buildLoadProfile({ appliances: d.appliances, bill: d.bill, loadSheddingHoursPerDay: d.site.loadSheddingHoursPerDay });
  const swaps = findSwaps(d.appliances, load.monthlyKwh, d.bill.tariffCategory);
  const r = runScenarios({
    load, tariffCategory: d.bill.tariffCategory, phase: d.bill.phase, sanctionedLoadKw: d.bill.sanctionedLoadKw,
    site: d.site, solar: d.solar, swaps, essentialKw: essentialKw(d.appliances), prices: DEFAULT_PRICES,
  });
  return { ...r, load };
}

describe("tariff", () => {
  it("unprotected: all units at the slab rate (no previous-slab benefit) + FC surcharge, taxed", () => {
    // 2026 schedule: 301–400 slab = 36.46, FC surcharge 3.23/u, GST 18% + ED 1.5%
    const b = monthlyBill(350, "residential_unprotected");
    expect(b.energyPkr).toBeCloseTo(350 * (36.46 + 3.23), 2);
    expect(b.totalPkr).toBeCloseTo(b.energyPkr * 1.195, 2);
    // crossing 200 → 201 moves every unit to the 33.10 slab
    expect(monthlyBill(201, "residential_unprotected").energyPkr).toBeCloseTo(201 * (33.1 + 3.23), 2);
    expect(monthlyBill(800, "residential_unprotected").energyPkr).toBeCloseTo(800 * (47.2 + 3.23), 2);
  });
  it("protected is telescopic with 1.43 surcharge", () => {
    expect(monthlyBill(150, "residential_protected").energyPkr).toBeCloseTo(100 * 10.54 + 50 * 13.01 + 150 * 1.43, 2);
  });
  it("TOU splits peak/off-peak", () => {
    expect(monthlyBill(500, "residential_tou", { peakShare: 0.25 }).energyPkr).toBeCloseTo(125 * 46.85 + 375 * 34.53 + 500 * 3.23, 2);
  });
  it("is monotonic in units", () => {
    let prev = 0;
    for (let u = 0; u <= 1200; u += 10) {
      const t = monthlyBill(u, "residential_unprotected").totalPkr;
      expect(t).toBeGreaterThanOrEqual(prev - 1e-6);
      prev = t;
    }
  });
});

describe("islamabad demo (single-phase trap)", () => {
  const d = getDemoProfile("islamabad_home")!;
  const r = run("islamabad_home");
  it("blocks net billing on single phase", () => {
    const rules = checkRules({ ...ruleContextFromBill(d.bill), proposedPvKw: 10, exports: true });
    const codes = rules.map((x) => x.code);
    expect(codes).toContain("NET_BILLING_THREE_PHASE_REQUIRED");
    expect(codes).toContain("NET_BILLING_CAP_SANCTIONED_LOAD");
    expect(r.scenarios.find((s) => s.kind === "on_grid_net_billing")!.feasible).toBe(false);
  });
  it("recommends a feasible zero-export hybrid with backup", () => {
    const best = r.scenarios.find((s) => s.kind === r.recommendation.best)!;
    expect(best.feasible).toBe(true);
    expect(["hybrid_tubular", "hybrid_lithium", "appliance_swaps_only"]).toContain(best.kind);
    if (best.design) expect(best.energy.exportedKwh).toBe(0);
  });
  it("finds the fan swap", () => {
    const fan = r.scenarios.find((s) => s.kind === "appliance_swaps_only")!;
    expect(fan.feasible).toBe(true);
    expect(fan.paybackYears).not.toBeNull();
  });
  it("bill check passes on demo bill", () => {
    expect(checkBill(d.bill).status).not.toBe("mismatch");
  });
  it("prints a summary table", () => {
    console.table(r.scenarios.map((s) => ({ kind: s.kind, ok: s.feasible, kw: s.design?.pvKw, capex: s.capexPkr, save: s.annualNetSavingsPkr, pb: s.paybackYears, ten: s.tenYearNetPkr, exp: s.energy.exportedKwh, self: s.energy.selfConsumptionRatio, cov: s.energy.outageHoursCoveredPerDay })));
    console.log(r.recommendation.rationale.en, "| annual kWh", Math.round(r.load.annualKwh), "daytime", r.load.daytimeShare);
  });
});

describe("lahore demo (3-phase)", () => {
  const r = run("lahore_3phase");
  it("on-grid is feasible and sized within cap, smaller than installer max or equal", () => {
    const og = r.scenarios.find((s) => s.kind === "on_grid_net_billing")!;
    expect(og.feasible).toBe(true);
    expect(og.design!.pvKw).toBeLessThanOrEqual(10);
    expect(r.installerSizeComparison).toBeDefined();
    expect(og.tenYearNetPkr).toBeGreaterThanOrEqual(r.installerSizeComparison!.tenYearNetPkr);
  });
  it("prints", () => {
    console.table(r.scenarios.map((s) => ({ kind: s.kind, ok: s.feasible, kw: s.design?.pvKw, capex: s.capexPkr, save: s.annualNetSavingsPkr, pb: s.paybackYears, ten: s.tenYearNetPkr, exp: s.energy.exportedKwh, self: s.energy.selfConsumptionRatio })));
    console.log(r.recommendation.rationale.en, r.installerSizeComparison);
  });
});
