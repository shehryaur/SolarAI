import { describe, expect, it } from "vitest";
import { getDemoProfile } from "@/agent/demo";
import { buildLoadProfile, DEFAULT_PRICES, essentialKw, findSwaps, runScenarios } from "@/engine";

function run(id: string, budgetPkr?: number) {
  const d = getDemoProfile(id)!;
  const load = buildLoadProfile({ appliances: d.appliances, bill: d.bill, loadSheddingHoursPerDay: d.site.loadSheddingHoursPerDay });
  const swaps = findSwaps(d.appliances, load.monthlyKwh, d.bill.tariffCategory);
  return runScenarios({
    load, tariffCategory: d.bill.tariffCategory, phase: d.bill.phase, sanctionedLoadKw: d.bill.sanctionedLoadKw,
    site: { ...d.site, budgetPkr }, solar: d.solar, swaps, essentialKw: essentialKw(d.appliances), prices: DEFAULT_PRICES,
  });
}
const capexOf = (r: ReturnType<typeof run>) => r.scenarios.find((s) => s.kind === r.recommendation.best)!.capexPkr;

describe("budget", () => {
  it("no budget → no budget block, same as before", () => {
    expect(run("lahore_3phase").recommendation.budget).toBeUndefined();
  });

  it("a generous budget doesn't change the pick", () => {
    const free = run("lahore_3phase");
    const rich = run("lahore_3phase", capexOf(free) * 3);
    expect(rich.recommendation.best).toBe(free.recommendation.best);
    expect(rich.recommendation.budget).toMatchObject({ fits: true, shortfallPkr: 0, phased: false });
  });

  it("a tight budget picks something affordable and says what full solar needs", () => {
    const free = run("lahore_3phase");
    const budget = Math.round(capexOf(free) * 0.6);
    const r = run("lahore_3phase", budget);
    expect(capexOf(r)).toBeLessThanOrEqual(budget * 1.05);
    expect(r.recommendation.budget!.unconstrainedCapexPkr).toBeGreaterThan(budget);
    expect(r.recommendation.budget!.shortfallPkr).toBeGreaterThan(0);
  });

  it("a budget below any solar → swaps now, solar later", () => {
    const r = run("islamabad_home", 60_000);
    expect(["appliance_swaps_only", "status_quo"]).toContain(r.recommendation.best);
    expect(r.recommendation.budget!.phased).toBe(true);
    expect(r.recommendation.budget!.note.en).toMatch(/solar later/);
  });
});
