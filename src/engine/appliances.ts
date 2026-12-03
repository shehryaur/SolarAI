import type {
  ApplianceCategory,
  ApplianceDetection,
  ApplianceItem,
  ApplianceSwap,
  Bill,
  LoadProfile,
  Season,
  TariffCategory,
} from "@/contracts";
import { APPLIANCES, DAYS_IN_MONTH } from "./data";
import { avoidedCostPkr } from "./tariff";

/** Month indexes (0=Jan) counted as summer / winter for seasonal appliances. */
const SUMMER = new Set([3, 4, 5, 6, 7, 8]); // Apr–Sep
const WINTER = new Set([10, 11, 0, 1]); // Nov–Feb

/** Default usage assumptions per category: hours/day, season, share during solar hours. */
const USAGE: Partial<Record<ApplianceCategory, { hours: number; season: Season; daytimeShare: number; essential: boolean }>> = {
  ceiling_fan_old: { hours: 14, season: "summer", daytimeShare: 0.45, essential: true },
  ceiling_fan_inverter: { hours: 14, season: "summer", daytimeShare: 0.45, essential: true },
  pedestal_fan: { hours: 8, season: "summer", daytimeShare: 0.5, essential: true },
  ac_1ton_non_inverter: { hours: 8, season: "summer", daytimeShare: 0.4, essential: false },
  ac_1_5ton_non_inverter: { hours: 8, season: "summer", daytimeShare: 0.4, essential: false },
  ac_1ton_inverter: { hours: 8, season: "summer", daytimeShare: 0.4, essential: false },
  ac_1_5ton_inverter: { hours: 8, season: "summer", daytimeShare: 0.4, essential: false },
  refrigerator_old: { hours: 24, season: "all_year", daytimeShare: 0.4, essential: true },
  refrigerator_inverter: { hours: 24, season: "all_year", daytimeShare: 0.4, essential: true },
  deep_freezer: { hours: 24, season: "all_year", daytimeShare: 0.4, essential: true },
  water_pump_1hp: { hours: 1, season: "all_year", daytimeShare: 0.6, essential: false },
  water_pump_0_5hp: { hours: 1, season: "all_year", daytimeShare: 0.6, essential: false },
  led_bulb: { hours: 6, season: "all_year", daytimeShare: 0.1, essential: true },
  tube_light: { hours: 6, season: "all_year", daytimeShare: 0.1, essential: true },
  energy_saver: { hours: 6, season: "all_year", daytimeShare: 0.1, essential: true },
  iron: { hours: 0.5, season: "all_year", daytimeShare: 0.6, essential: false },
  washing_machine: { hours: 1, season: "all_year", daytimeShare: 0.8, essential: false },
  microwave: { hours: 0.3, season: "all_year", daytimeShare: 0.4, essential: false },
  water_dispenser: { hours: 10, season: "all_year", daytimeShare: 0.5, essential: false },
  led_tv: { hours: 5, season: "all_year", daytimeShare: 0.3, essential: true },
  computer_laptop: { hours: 6, season: "all_year", daytimeShare: 0.6, essential: true },
  computer_desktop: { hours: 6, season: "all_year", daytimeShare: 0.6, essential: true },
  electric_geyser: { hours: 2, season: "winter", daytimeShare: 0.3, essential: false },
  ups_charging: { hours: 4, season: "all_year", daytimeShare: 0.5, essential: false },
};
const DEFAULT_USAGE = { hours: 2, season: "all_year" as Season, daytimeShare: 0.4, essential: false };

export function usageDefaults(category: ApplianceCategory) {
  return USAGE[category] ?? DEFAULT_USAGE;
}

/** Turn a vision detection into a load item. Watts come from the nameplate if read, else the table. */
export function itemFromDetection(d: ApplianceDetection, id: string): ApplianceItem {
  const spec = APPLIANCES[d.category];
  const u = usageDefaults(d.category);
  const plausibleNameplate =
    d.nameplateWatts !== undefined && d.nameplateWatts >= spec.wattsMin * 0.5 && d.nameplateWatts <= spec.wattsMax * 1.5;
  return {
    id,
    category: d.category,
    label: d.brandModel,
    quantity: d.quantityVisible,
    watts: plausibleNameplate ? (d.nameplateWatts as number) : spec.watts,
    wattsSource: plausibleNameplate ? "user" : "table",
    nameplateWatts: d.nameplateWatts,
    hoursPerDay: u.hours,
    season: u.season,
    daytimeShare: u.daytimeShare,
    confirmedByUser: false,
  };
}

export function itemFromCategory(category: ApplianceCategory, quantity: number, id: string, overrides: Partial<ApplianceItem> = {}): ApplianceItem {
  const u = usageDefaults(category);
  return {
    id,
    category,
    quantity,
    watts: APPLIANCES[category].watts,
    wattsSource: "table",
    hoursPerDay: u.hours,
    season: u.season,
    daytimeShare: u.daytimeShare,
    confirmedByUser: false,
    ...overrides,
  };
}

function activeInMonth(season: Season, m: number): boolean {
  if (season === "all_year") return true;
  if (season === "summer") return SUMMER.has(m);
  return WINTER.has(m);
}

/** kWh/day for one item (duty cycle applied). */
export function itemDailyKwh(a: ApplianceItem): number {
  const duty = APPLIANCES[a.category]?.dutyCycle ?? 1;
  return (a.quantity * a.watts * a.hoursPerDay * duty) / 1000;
}

export function applianceMonthlyKwh(items: ApplianceItem[]): number[] {
  return DAYS_IN_MONTH.map((days, m) =>
    items.filter((a) => activeInMonth(a.season, m)).reduce((s, a) => s + itemDailyKwh(a) * days, 0),
  );
}

/**
 * Monthly kWh from bill history (index by calendar month). Months the bill doesn't cover are filled
 * from the appliance model scaled to match the bill months we do have; if no appliances, from the
 * mean of known months.
 */
export function monthlyFromBill(bill: Bill, items: ApplianceItem[]): { monthly: number[]; covered: number } {
  const known: (number | undefined)[] = Array(12).fill(undefined);
  for (const h of [...bill.history, { month: bill.billingMonth, units: bill.currentUnits }]) {
    const m = Number(h.month.slice(5, 7)) - 1;
    known[m] = h.units; // later entries (current month) win
  }
  const covered = known.filter((v) => v !== undefined).length;
  const model = applianceMonthlyKwh(items);
  const knownIdx = known.map((v, i) => (v !== undefined ? i : -1)).filter((i) => i >= 0);
  const modelSumKnown = knownIdx.reduce((s, i) => s + model[i], 0);
  const billSumKnown = knownIdx.reduce((s, i) => s + (known[i] as number), 0);
  const scale = modelSumKnown > 0 ? billSumKnown / modelSumKnown : 0;
  const mean = covered > 0 ? billSumKnown / covered : 0;
  const monthly = known.map((v, i) => (v !== undefined ? v : scale > 0 ? model[i] * scale : mean));
  return { monthly, covered };
}

export function buildLoadProfile(input: {
  appliances: ApplianceItem[];
  bill?: Bill;
  loadSheddingHoursPerDay: number;
}): LoadProfile {
  const { appliances, bill } = input;
  const applianceMonthly = applianceMonthlyKwh(appliances);
  let monthlyKwh: number[];
  let source: LoadProfile["monthlyKwhSource"];
  if (bill && (bill.history.length > 0 || bill.currentUnits > 0)) {
    const r = monthlyFromBill(bill, appliances);
    monthlyKwh = r.monthly;
    source = appliances.length > 0 && r.covered < 12 ? "blended" : "bill";
  } else {
    monthlyKwh = applianceMonthly;
    source = "appliances";
  }

  // Daytime share: kWh-weighted from appliances over the year; 0.4 default (typical PK household).
  const annualApplianceKwh = appliances.reduce((s, a) => s + itemDailyKwh(a) * activeDays(a.season), 0);
  const daytimeShare =
    annualApplianceKwh > 0
      ? appliances.reduce((s, a) => s + itemDailyKwh(a) * activeDays(a.season) * a.daytimeShare, 0) / annualApplianceKwh
      : 0.4;

  // Peak demand: summer appliances running together, diversity 0.7. Floor at 1 kW.
  const peakKw = Math.max(1, (appliances.reduce((s, a) => s + (a.season !== "winter" ? a.quantity * a.watts : 0), 0) / 1000) * 0.7);

  // Essentials (fans, lights, fridge, TV, laptops) through one outage block (≤3 h).
  const essentialKw = appliances
    .filter((a) => usageDefaults(a.category).essential)
    .reduce((s, a) => s + (a.quantity * a.watts * (APPLIANCES[a.category]?.dutyCycle ?? 1)) / 1000, 0);
  const essentialKwhPerOutage = essentialKw * Math.min(Math.max(input.loadSheddingHoursPerDay, 0), 3);

  return {
    appliances,
    monthlyKwh,
    monthlyKwhSource: source,
    daytimeShare: clamp(daytimeShare, 0.1, 0.9),
    peakDemandKw: round2(peakKw),
    essentialKwhPerOutage: round2(essentialKwhPerOutage),
    annualKwh: monthlyKwh.reduce((s, v) => s + v, 0),
  };
}

/**
 * Rough appliance mix for a home we only have a bill for (no photos, nothing the user said).
 * Deterministic: a typical Pakistani base kit, fans scaled to summer units, and ACs to explain
 * whatever summer consumption is left. Every item is marked `estimated` so the UI says so.
 */
export function estimateAppliancesFromBill(bill: Bill): ApplianceItem[] {
  const byMonth: (number | undefined)[] = Array(12).fill(undefined);
  for (const h of [...bill.history, { month: bill.billingMonth, units: bill.currentUnits }]) {
    const m = Number(h.month.slice(5, 7)) - 1;
    if (m >= 0 && m < 12 && h.units > 0) byMonth[m] = h.units;
  }
  const mean = (idx: number[]) => {
    const v = idx.map((i) => byMonth[i]).filter((x): x is number => x !== undefined);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
  };
  const peakSummer = mean([5, 6, 7]) ?? mean([3, 4, 8]); // Jun–Aug, else Apr/May/Sep
  const anyMonth = mean([...Array(12).keys()]) ?? bill.currentUnits;
  if (!anyMonth || anyMonth <= 0) return [];

  const mk = (category: ApplianceCategory, quantity: number) =>
    itemFromCategory(category, quantity, `est-${category}`, { label: "Estimated from bill", estimated: true });

  const out: ApplianceItem[] = [mk("led_bulb", anyMonth < 150 ? 5 : 8), mk("led_tv", 1)];
  if (anyMonth >= 100) out.push(mk("refrigerator_old", 1), mk("water_pump_0_5hp", 1), mk("iron", 1));
  if (anyMonth >= 200) out.push(mk("washing_machine", 1));

  const summer = peakSummer ?? anyMonth;
  const fans = Math.min(7, Math.max(2, Math.round(2 + summer / 200)));
  out.push(mk("ceiling_fan_old", fans));

  // ACs only if we actually see summer units (a winter-only bill can't tell us).
  if (peakSummer !== undefined) {
    const summerModel = applianceMonthlyKwh(out)[6]; // July, all summer items on
    const acMonthly = itemDailyKwh(mk("ac_1_5ton_non_inverter", 1)) * 31;
    const acs = Math.min(5, Math.max(0, Math.round(((peakSummer - summerModel) * 0.9) / acMonthly)));
    if (acs > 0) out.push(mk("ac_1_5ton_non_inverter", acs));
  }
  return out;
}

/** Essential load in kW (for battery backup sizing). */
export function essentialKw(appliances: ApplianceItem[]): number {
  return appliances
    .filter((a) => usageDefaults(a.category).essential)
    .reduce((s, a) => s + (a.quantity * a.watts * (APPLIANCES[a.category]?.dutyCycle ?? 1)) / 1000, 0);
}

/**
 * High-ROI swaps (old fan → inverter fan etc.). Savings valued at the household's marginal
 * tax-inclusive rate for each month the appliance runs.
 */
export function findSwaps(appliances: ApplianceItem[], monthlyKwh: number[], category: TariffCategory): ApplianceSwap[] {
  const swaps: ApplianceSwap[] = [];
  for (const a of appliances) {
    const spec = APPLIANCES[a.category];
    if (!spec?.swapTo || !spec.swapCostPkr) continue;
    const to = APPLIANCES[spec.swapTo];
    const newWatts = to.watts;
    if (newWatts >= a.watts) continue;
    const duty = spec.dutyCycle;
    let kwhYear = 0;
    let pkrYear = 0;
    DAYS_IN_MONTH.forEach((days, m) => {
      if (!activeInMonth(a.season, m)) return;
      const kwh = (a.quantity * (a.watts - newWatts) * a.hoursPerDay * duty * days) / 1000;
      kwhYear += kwh;
      pkrYear += avoidedCostPkr(monthlyKwh[m], Math.min(kwh, monthlyKwh[m]), category);
    });
    const cost = spec.swapCostPkr * a.quantity;
    swaps.push({
      fromCategory: a.category,
      toCategory: spec.swapTo,
      quantity: a.quantity,
      costPkr: cost,
      kwhSavedPerYear: round2(kwhYear),
      pkrSavedPerYear: Math.round(pkrYear),
      paybackMonths: pkrYear > 0 ? round1((cost / pkrYear) * 12) : 999,
    });
  }
  return swaps.sort((x, y) => x.paybackMonths - y.paybackMonths);
}

/** Appliance list after applying swaps with payback ≤ maxMonths. */
export function applySwaps(appliances: ApplianceItem[], swaps: ApplianceSwap[], maxPaybackMonths = 36): ApplianceItem[] {
  const chosen = new Set(swaps.filter((s) => s.paybackMonths <= maxPaybackMonths).map((s) => s.fromCategory));
  return appliances.map((a) =>
    chosen.has(a.category) && APPLIANCES[a.category].swapTo
      ? { ...a, category: APPLIANCES[a.category].swapTo as ApplianceCategory, watts: APPLIANCES[APPLIANCES[a.category].swapTo as ApplianceCategory].watts, wattsSource: "table" as const }
      : a,
  );
}

function activeDays(season: Season): number {
  return DAYS_IN_MONTH.reduce((s, d, m) => s + (activeInMonth(season, m) ? d : 0), 0);
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
