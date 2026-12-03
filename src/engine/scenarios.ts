import type {
  ApplianceSwap,
  BatteryChemistry,
  LoadProfile,
  MeterPhase,
  Msg,
  PriceSnapshot,
  Recommendation,
  ScenarioKind,
  ScenarioResult,
  Site,
  SolarResource,
  SystemDesign,
  TariffCategory,
} from "@/contracts";
import { CHEMISTRY, sizeBattery } from "./battery";
import { DAYS_IN_MONTH, priceOf, TARIFFS, type TariffTable } from "./data";
import { generatorAnnualCostPkr } from "./generator";
import { exportRatePkr, netBillingCapKw, netBillingEligible } from "./nepra2026";
import { cashflow } from "./payback";
import { ASSUMPTIONS, energyBalance, pickInverterKw, sumBalance, yieldPerKwPerDay } from "./sizing";
import { monthlyBill } from "./tariff";

export const DEFAULT_PANEL_WATT = 615;
const PANEL_AREA_M2 = 2.6; // ~2.38 × 1.13 m module incl. gaps
const BOS_DC_CABLE_M = 40;

export interface ScenarioContext {
  load: LoadProfile;
  tariffCategory: TariffCategory;
  phase: MeterPhase;
  sanctionedLoadKw: number;
  site: Site;
  solar: SolarResource;
  shadingMonthlyLossPct?: number[];
  swaps: ApplianceSwap[];
  essentialKw: number;
  prices: PriceSnapshot;
  panelWatt?: number;
  tariffs?: TariffTable;
}

interface Baseline {
  gridBillPkr: number;
  generatorPkr: number;
}

function baseline(ctx: ScenarioContext): Baseline {
  const tariffs = ctx.tariffs ?? TARIFFS;
  const grid = ctx.load.monthlyKwh.reduce((s, u) => s + monthlyBill(u, ctx.tariffCategory, { tariffs }).totalPkr, 0);
  const gen = ctx.site.generator?.owned ? generatorAnnualCostPkr(ctx.site.generator, ctx.site.loadSheddingHoursPerDay).totalPkr : 0;
  return { gridBillPkr: grid, generatorPkr: gen };
}

function bosCapex(prices: PriceSnapshot, pvW: number, elevated: boolean): number {
  const p = (c: Parameters<typeof priceOf>[1]) => priceOf(prices, c).typicalPkr;
  return (
    pvW * p("panel_new_tier1") +
    pvW * p(elevated ? "structure_elevated" : "structure_standard") +
    pvW * p("installation_labour") +
    BOS_DC_CABLE_M * p("dc_cable_6mm") +
    2 * p("dc_breaker") +
    p("spd_dc") +
    p("earthing_kit")
  );
}

interface Candidate {
  kind: ScenarioKind;
  pvKw: number;
  panelCount: number;
  inverterKw: number;
  inverterType: "on_grid" | "hybrid";
  chem: BatteryChemistry;
  batteryNominal: number;
  batteryUsable: number;
  exportAllowed: boolean;
}

function evaluateSolar(ctx: ScenarioContext, c: Candidate, base: Baseline): ScenarioResult {
  const tariffs = ctx.tariffs ?? TARIFFS;
  const site = ctx.site;
  const yieldDay = yieldPerKwPerDay(ctx.solar, site.panelTiltDeg, site.panelAzimuthDeg, ctx.shadingMonthlyLossPct);
  const rt = c.chem === "none" ? 0 : CHEMISTRY[c.chem].roundTrip;
  const months = energyBalance({
    monthlyKwh: ctx.load.monthlyKwh,
    daytimeShare: ctx.load.daytimeShare,
    pvKw: c.pvKw,
    yieldPerKwDay: yieldDay,
    batteryUsableKwh: c.batteryUsable,
    roundTrip: rt,
    exportAllowed: c.exportAllowed,
  });
  const tot = sumBalance(months);
  const after = months.reduce((s, m) => s + monthlyBill(m.importKwh, ctx.tariffCategory, { tariffs }).totalPkr, 0);
  const exportCredit = tot.exportKwh * exportRatePkr(tariffs);

  // Backup: hybrid covers daytime outages from PV and night outages from battery.
  const ls = site.loadSheddingHoursPerDay;
  const essential = Math.max(ctx.essentialKw, 0.3);
  const covered = c.inverterType === "hybrid" ? Math.min(ls, ls * 0.5 + c.batteryUsable / essential) : 0;
  // The battery only carries essentials, so the generator keeps running for the rest of the load
  // (ACs, pump). Credit avoided fuel in proportion to the share of load the battery takes over.
  const takeover = Math.min(1, Math.max(0.3, essential / Math.max(ctx.load.peakDemandKw, essential)));
  const gen = site.generator?.owned
    ? generatorAnnualCostPkr(site.generator, Math.max(0, ls - covered * takeover)).totalPkr
    : 0;

  const pvW = c.pvKw * 1000;
  const p = (k: Parameters<typeof priceOf>[1]) => priceOf(ctx.prices, k).typicalPkr;
  const inverterCost = c.inverterKw * p(c.inverterType === "on_grid" ? "inverter_on_grid" : "inverter_hybrid");
  const batteryCost = c.chem === "none" ? 0 : c.batteryNominal * p(c.chem === "lithium" ? "battery_lithium" : "battery_tubular");
  const nbFee = c.exportAllowed ? p("net_billing_application") : 0;
  const capex = bosCapex(ctx.prices, pvW, site.structureHeightM > 1) + inverterCost + batteryCost + nbFee;

  const annualCosts = gen; // fuel still burned for uncovered outage hours
  const net = base.gridBillPkr + base.generatorPkr - (after - exportCredit) - annualCosts;
  const cf = cashflow({
    capexPkr: capex,
    annualNetSavingsPkr: net,
    pvShare: 1,
    replacement: c.chem === "tubular" ? { costPkr: batteryCost, everyYears: CHEMISTRY.tubular.lifeYears } : undefined,
  });

  const warnings: Msg[] = [];
  if (!c.exportAllowed && tot.curtailedKwh > tot.pvKwh * 0.15) {
    warnings.push({
      en: `${Math.round((tot.curtailedKwh / tot.pvKwh) * 100)}% of solar output is wasted (no export allowed) — a smaller array or a 3-phase net-billing connection would help.`,
      ur: `سولر کی ${Math.round((tot.curtailedKwh / tot.pvKwh) * 100)}٪ بجلی ضائع ہو رہی ہے — چھوٹا سسٹم یا تھری فیز نیٹ بلنگ بہتر ہوگی۔`,
    });
  }
  if (c.chem === "tubular") {
    warnings.push({
      en: `Tubular batteries need replacing about every ${CHEMISTRY.tubular.lifeYears} years with daily cycling — that cost is included.`,
      ur: `ٹیوبلر بیٹریاں روزانہ استعمال میں تقریباً ہر ${CHEMISTRY.tubular.lifeYears} سال بعد بدلنی پڑتی ہیں — یہ خرچ شامل ہے۔`,
    });
  }

  const design: SystemDesign = {
    pvKw: round2(c.pvKw),
    panelWatt: ctx.panelWatt ?? DEFAULT_PANEL_WATT,
    panelCount: c.panelCount,
    inverterKw: c.inverterKw,
    inverterType: c.inverterType,
    batteryChemistry: c.chem,
    batteryKwhNominal: c.batteryNominal,
    batteryKwhUsable: c.batteryUsable,
    tiltDeg: site.panelTiltDeg,
    azimuthDeg: site.panelAzimuthDeg,
  };

  return {
    kind: c.kind,
    feasible: true,
    design,
    capexPkr: Math.round(capex),
    annualCostsPkr: Math.round(annualCosts),
    annualNetSavingsPkr: Math.round(net),
    paybackYears: cf.paybackYears,
    paybackDays: cf.paybackDays,
    tenYearNetPkr: cf.tenYearNetPkr,
    energy: {
      pvGenerationKwh: Math.round(tot.pvKwh),
      selfConsumedKwh: Math.round(tot.selfKwh),
      exportedKwh: Math.round(tot.exportKwh),
      gridImportKwh: Math.round(tot.importKwh),
      selfConsumptionRatio: tot.pvKwh > 0 ? round2(Math.min(1, tot.selfKwh / tot.pvKwh)) : 0,
      outageHoursCoveredPerDay: round2(covered),
    },
    annualGridBillBeforePkr: Math.round(base.gridBillPkr),
    annualGridBillAfterPkr: Math.round(after),
    exportCreditPkr: Math.round(exportCredit),
    assumptions: [
      ...ASSUMPTIONS,
      ...(c.inverterType === "hybrid" && site.generator?.owned
        ? [`During outages the battery runs essentials only; avoided generator fuel is credited at ${Math.round(takeover * 100)}% of covered hours.`]
        : []),
    ],
    warnings,
  };
}

function maxPanels(ctx: ScenarioContext, panelW: number, capKw: number | null): number {
  const byRoof = ctx.site.usableRoofAreaM2 ? Math.floor(ctx.site.usableRoofAreaM2 / PANEL_AREA_M2) : 60;
  const byCap = capKw === null ? 60 : Math.floor((capKw * 1000) / panelW);
  return Math.max(0, Math.min(byRoof, byCap, 60));
}

/** Sweep array size, keep the one with the best 10-year net. Ties → smaller system. */
/** Upfront spend allowed against a budget (quotes vary; a few % over is still "within budget"). */
export const BUDGET_SLACK = 1.05;
const withinBudget = (capexPkr: number, budget?: number) => budget === undefined || capexPkr <= budget * BUDGET_SLACK;

/**
 * Best array size by 10-year value. With a budget, the best size that fits it; `full` is the
 * unconstrained best (same object when the budget doesn't bind, or when nothing fits).
 */
function bestSize(
  ctx: ScenarioContext,
  base: Baseline,
  make: (n: number) => Candidate | null,
  maxN: number,
): { pick: ScenarioResult; full: ScenarioResult } | null {
  const budget = ctx.site.budgetPkr;
  let best: ScenarioResult | null = null;
  let bestFit: ScenarioResult | null = null;
  for (let n = 2; n <= maxN; n++) {
    const c = make(n);
    if (!c) continue;
    const r = evaluateSolar(ctx, c, base);
    if (!best || r.tenYearNetPkr > best.tenYearNetPkr + 1000) best = r;
    if (budget !== undefined && withinBudget(r.capexPkr, budget) && (!bestFit || r.tenYearNetPkr > bestFit.tenYearNetPkr + 1000)) bestFit = r;
  }
  if (!best) return null;
  if (bestFit && bestFit !== best) {
    bestFit = { ...bestFit, assumptions: [...bestFit.assumptions, `Sized to fit a Rs ${fmt(budget!)} budget; best-value size is ${round2(best.design?.pvKw ?? 0)} kW.`] };
  }
  return { pick: bestFit ?? best, full: best };
}

function infeasible(kind: ScenarioKind, base: Baseline, reason: Msg): ScenarioResult {
  return {
    kind,
    feasible: false,
    capexPkr: 0,
    annualCostsPkr: 0,
    annualNetSavingsPkr: 0,
    paybackYears: null,
    paybackDays: null,
    tenYearNetPkr: 0,
    energy: { pvGenerationKwh: 0, selfConsumedKwh: 0, exportedKwh: 0, gridImportKwh: 0, selfConsumptionRatio: 0, outageHoursCoveredPerDay: 0 },
    annualGridBillBeforePkr: Math.round(base.gridBillPkr),
    annualGridBillAfterPkr: Math.round(base.gridBillPkr),
    exportCreditPkr: 0,
    assumptions: [],
    warnings: [reason],
  };
}

export interface ScenarioRun {
  scenarios: ScenarioResult[];
  recommendation: Recommendation;
  bestDesign?: SystemDesign;
  /** What a typical installer would sell: on-grid at the full sanctioned-load cap. */
  installerSizeComparison?: { pvKw: number; tenYearNetPkr: number; paybackYears: number | null };
}

export function runScenarios(ctx: ScenarioContext): ScenarioRun {
  const tariffs = ctx.tariffs ?? TARIFFS;
  const base = baseline(ctx);
  const panelW = ctx.panelWatt ?? DEFAULT_PANEL_WATT;
  /** Unconstrained best size per solar kind, when the budget forced a smaller one. */
  const fullSize: Partial<Record<ScenarioKind, ScenarioResult>> = {};
  const eligible = netBillingEligible({ phase: ctx.phase }, tariffs);
  const capKw = netBillingCapKw(ctx.sanctionedLoadKw, tariffs);
  const ls = ctx.site.loadSheddingHoursPerDay;
  const out: ScenarioResult[] = [];

  // status quo
  out.push({
    ...infeasible("status_quo", base, { en: "Keep paying the grid as today." }),
    feasible: true,
    annualCostsPkr: Math.round(base.generatorPkr),
    warnings: base.generatorPkr > 0 ? [{ en: `Generator fuel for ${ls} h/day outages is included.` }] : [],
  });

  // appliance swaps only
  const goodSwaps = ctx.swaps.filter((s) => s.paybackMonths <= 36);
  if (goodSwaps.length > 0) {
    const capex = goodSwaps.reduce((s, x) => s + x.costPkr, 0);
    const save = goodSwaps.reduce((s, x) => s + x.pkrSavedPerYear, 0);
    const cf = cashflow({ capexPkr: capex, annualNetSavingsPkr: save, pvShare: 0 });
    out.push({
      ...infeasible("appliance_swaps_only", base, { en: "" }),
      feasible: true,
      capexPkr: Math.round(capex),
      annualNetSavingsPkr: Math.round(save),
      paybackYears: cf.paybackYears,
      paybackDays: cf.paybackDays,
      tenYearNetPkr: cf.tenYearNetPkr,
      annualGridBillAfterPkr: Math.round(base.gridBillPkr - save),
      assumptions: ["Only swaps that pay back within 36 months are included."],
      warnings: [],
    });
  } else {
    out.push(infeasible("appliance_swaps_only", base, { en: "No appliance swap pays back within 3 years.", ur: "کوئی آلہ بدلنا 3 سال میں فائدہ مند نہیں۔" }));
  }

  // on-grid net billing
  let installer: ScenarioRun["installerSizeComparison"];
  if (!eligible) {
    out.push(
      infeasible("on_grid_net_billing", base, {
        en: "Net billing needs a 3-phase connection; this meter is not 3-phase.",
        ur: "نیٹ بلنگ کے لیے تھری فیز کنکشن ضروری ہے۔",
      }),
    );
  } else {
    const maxN = maxPanels(ctx, panelW, capKw);
    const make = (n: number): Candidate => {
      const pvKw = (n * panelW) / 1000;
      return { kind: "on_grid_net_billing", pvKw, panelCount: n, inverterKw: pickInverterKw("on_grid", pvKw, ctx.load.peakDemandKw), inverterType: "on_grid", chem: "none", batteryNominal: 0, batteryUsable: 0, exportAllowed: true };
    };
    const best = bestSize(ctx, base, make, maxN);
    out.push(best?.pick ?? infeasible("on_grid_net_billing", base, { en: "Sanctioned load or roof too small for any array." }));
    if (best) fullSize.on_grid_net_billing = best.full;
    if (maxN >= 2) {
      const full = evaluateSolar(ctx, make(maxN), base);
      installer = { pvKw: round2(full.design?.pvKw ?? 0), tenYearNetPkr: full.tenYearNetPkr, paybackYears: full.paybackYears };
    }
  }

  // hybrids — battery sized for essentials through one outage block (min 1 module)
  for (const chem of ["tubular", "lithium"] as const) {
    const kind: ScenarioKind = chem === "tubular" ? "hybrid_tubular" : "hybrid_lithium";
    const bat = sizeBattery(chem, Math.max(ctx.load.essentialKwhPerOutage, 1));
    // Without net billing a hybrid runs zero-export; cap array at ~2× daytime peak to limit waste.
    const cap = eligible ? capKw : null;
    const maxN = maxPanels(ctx, panelW, cap);
    const make = (n: number): Candidate => {
      const pvKw = (n * panelW) / 1000;
      return { kind, pvKw, panelCount: n, inverterKw: pickInverterKw("hybrid", pvKw, ctx.load.peakDemandKw), inverterType: "hybrid", chem, batteryNominal: bat.nominalKwh, batteryUsable: bat.usableKwh, exportAllowed: eligible };
    };
    const best = bestSize(ctx, base, make, maxN);
    out.push(best?.pick ?? infeasible(kind, base, { en: "Roof too small for any array." }));
    if (best) fullSize[kind] = best.full;
  }

  // generator only
  const gen = ctx.site.generator;
  if (ls <= 0) {
    out.push(infeasible("generator_only", base, { en: "No load-shedding reported — a generator adds cost without benefit." }));
  } else {
    const g = gen ?? {
      kva: 5,
      fuel: "petrol" as const,
      litresPerHour: 2,
      fuelPricePkrPerLitre: 270,
      maintenancePkrPerYear: 15000,
      owned: false,
    };
    const run = generatorAnnualCostPkr(g, ls).totalPkr;
    const capex = g.owned ? 0 : (g.purchasePkr ?? priceOf(ctx.prices, "generator_petrol_5kva").typicalPkr);
    const extra = g.owned ? 0 : run; // owned generator is already in the baseline
    const cf = cashflow({ capexPkr: capex, annualNetSavingsPkr: -extra, pvShare: 0 });
    out.push({
      ...infeasible("generator_only", base, { en: "" }),
      feasible: true,
      capexPkr: Math.round(capex),
      annualCostsPkr: Math.round(run),
      annualNetSavingsPkr: Math.round(-extra),
      paybackYears: null,
      paybackDays: null,
      tenYearNetPkr: cf.tenYearNetPkr,
      energy: { pvGenerationKwh: 0, selfConsumedKwh: 0, exportedKwh: 0, gridImportKwh: Math.round(ctx.load.annualKwh), selfConsumptionRatio: 0, outageHoursCoveredPerDay: ls },
      assumptions: [`Generator ${g.kva} kVA, ${g.litresPerHour} L/h at Rs ${g.fuelPricePkrPerLitre}/L for ${ls} h/day.`],
      warnings: [{ en: "A generator never pays back — it only buys backup hours.", ur: "جنریٹر کبھی پیسے واپس نہیں کرتا — صرف بیک اپ دیتا ہے۔" }],
    });
  }

  const recommendation = recommend(out, ctx, fullSize);
  const bestDesign = out.find((s) => s.kind === recommendation.best)?.design;
  return { scenarios: out, recommendation, bestDesign, installerSizeComparison: installer };
}

const SOLAR_KINDS: ScenarioKind[] = ["on_grid_net_billing", "hybrid_tubular", "hybrid_lithium"];

export function recommend(
  scenarios: ScenarioResult[],
  ctx: Pick<ScenarioContext, "site">,
  fullSize: Partial<Record<ScenarioKind, ScenarioResult>> = {},
): Recommendation {
  const ls = ctx.site.loadSheddingHoursPerDay;
  const budget = ctx.site.budgetPkr;
  const byValue = (a: ScenarioResult, b: ScenarioResult) => b.tenYearNetPkr - a.tenYearNetPkr;
  const feasible = scenarios.filter((s) => s.feasible).sort(byValue);

  /** Pick by 10-year value, with the reliability tie-break: ≥2 h/day load-shedding prefers the best hybrid within 15%. */
  const pickBest = (pool: ScenarioResult[]): ScenarioKind => {
    let best = pool[0]?.kind ?? "status_quo";
    const solar = pool.filter((s) => SOLAR_KINDS.includes(s.kind));
    const bestHybrid = solar.find((s) => s.kind !== "on_grid_net_billing");
    if (ls >= 2 && bestHybrid && solar[0] && bestHybrid.tenYearNetPkr >= solar[0].tenYearNetPkr * 0.85 && best === solar[0].kind) best = bestHybrid.kind;
    return best;
  };

  const affordable = feasible.filter((s) => withinBudget(s.capexPkr, budget));
  const best = pickBest(budget === undefined ? feasible : affordable);
  const ranking = [best, ...affordable.map((s) => s.kind).filter((k) => k !== best), ...feasible.map((s) => s.kind).filter((k) => k !== best && !affordable.some((a) => a.kind === k))];
  const chosen = scenarios.find((s) => s.kind === best)!;
  const swaps = scenarios.find((s) => s.kind === "appliance_swaps_only");
  const doSwapsFirst = !!swaps?.feasible && swaps.paybackYears !== null && (chosen.paybackYears === null || swaps.paybackYears < chosen.paybackYears);

  const label = KIND_LABEL[best];
  const pb = chosen.paybackYears === null ? "no payback" : `${chosen.paybackYears.toFixed(1)}-yr payback`;
  const en =
    best === "status_quo"
      ? "No option beats your current setup over 10 years."
      : `${label.en}: Rs ${fmt(chosen.capexPkr)}, saves Rs ${fmt(chosen.annualNetSavingsPkr)}/yr, ${pb}.`;
  const ur =
    best === "status_quo"
      ? "10 سال میں کوئی آپشن موجودہ نظام سے بہتر نہیں۔"
      : `${label.ur}: ${fmt(chosen.capexPkr)} روپے، سالانہ بچت ${fmt(chosen.annualNetSavingsPkr)} روپے۔`;

  let budgetFit: Recommendation["budget"];
  if (budget !== undefined) {
    const unconstrained = feasible.map((s) => fullSize[s.kind] ?? s).sort(byValue);
    const freeKind = pickBest(unconstrained);
    const free = unconstrained.find((s) => s.kind === freeKind)!;
    const shortfall = Math.max(0, Math.round(free.capexPkr - budget));
    const fits = withinBudget(chosen.capexPkr, budget);
    const smaller = free.kind !== best || (free.design?.pvKw ?? 0) > (chosen.design?.pvKw ?? 0) + 1e-6;
    const phased = smaller && shortfall > 0 && SOLAR_KINDS.includes(free.kind);
    const freeLabel = KIND_LABEL[free.kind];
    const note: Msg = !smaller
      ? { en: `Fits your Rs ${fmt(budget)} budget.`, ur: `آپ کے ${fmt(budget)} روپے کے بجٹ میں۔` }
      : phased && !SOLAR_KINDS.includes(best)
        ? { en: `Solar needs about Rs ${fmt(free.capexPkr)}. Start with ${label.en.toLowerCase()} now, add solar later.`, ur: `سولر کے لیے تقریباً ${fmt(free.capexPkr)} روپے چاہئیں۔ ابھی ${label.ur}، سولر بعد میں۔` }
        : { en: `Best within budget. ${freeLabel.en} would need Rs ${fmt(shortfall)} more.`, ur: `بجٹ میں بہترین۔ ${freeLabel.ur} کے لیے ${fmt(shortfall)} روپے مزید چاہئیں۔` };
    budgetFit = { budgetPkr: budget, fits, unconstrainedBest: free.kind, unconstrainedCapexPkr: Math.round(free.capexPkr), shortfallPkr: shortfall, phased, note };
  }
  return { best, ranking, rationale: { en, ur }, doSwapsFirst, ...(budgetFit ? { budget: budgetFit } : {}) };
}

/** Short names for one-line summaries. */
export const KIND_SHORT: Record<ScenarioKind, Msg & { ur: string }> = {
  status_quo: { en: "Stay on grid", ur: "صرف گرڈ" },
  appliance_swaps_only: { en: "Swap old appliances", ur: "پرانے آلات بدلیں" },
  on_grid_net_billing: { en: "On-grid solar", ur: "آن گرڈ سولر" },
  hybrid_tubular: { en: "Hybrid + tubular", ur: "ہائبرڈ + ٹیوبلر" },
  hybrid_lithium: { en: "Hybrid + lithium", ur: "ہائبرڈ + لیتھیم" },
  generator_only: { en: "Generator", ur: "جنریٹر" },
};

export const KIND_LABEL: Record<ScenarioKind, Msg & { ur: string }> = {
  status_quo: { en: "Keep current setup", ur: "موجودہ نظام" },
  appliance_swaps_only: { en: "Swap old appliances only", ur: "صرف پرانے آلات بدلیں" },
  on_grid_net_billing: { en: "On-grid solar (net billing)", ur: "آن گرڈ سولر (نیٹ بلنگ)" },
  hybrid_tubular: { en: "Hybrid solar + tubular batteries", ur: "ہائبرڈ سولر + ٹیوبلر بیٹری" },
  hybrid_lithium: { en: "Hybrid solar + lithium battery", ur: "ہائبرڈ سولر + لیتھیم بیٹری" },
  generator_only: { en: "Generator only", ur: "صرف جنریٹر" },
};

export function fmt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}
const round2 = (n: number) => Math.round(n * 100) / 100;
export { DAYS_IN_MONTH };
