import type { TariffCategory } from "@/contracts";
import { TARIFFS, type CategoryTariff, type Slab, type TariffTable } from "./data";

export interface MonthlyBill {
  units: number;
  energyPkr: number;
  taxesPkr: number;
  fixedPkr: number;
  totalPkr: number;
}

/** Tariff category used for billing. "unknown" is treated as unprotected (the common case, and conservative). */
export function effectiveCategory(c: TariffCategory): Exclude<TariffCategory, "unknown"> {
  return c === "unknown" ? "residential_unprotected" : c;
}

function slabMarginal(units: number, slabs: Slab[]): number {
  let remaining = units;
  let prev = 0;
  let cost = 0;
  for (const s of slabs) {
    const cap = s.upTo ?? Infinity;
    const inSlab = Math.max(0, Math.min(remaining, cap - prev));
    cost += inSlab * s.rate;
    remaining -= inSlab;
    prev = cap;
    if (remaining <= 0) break;
  }
  // Above the last capped slab: bill at the last rate.
  if (remaining > 0) cost += remaining * slabs[slabs.length - 1].rate;
  return cost;
}

/**
 * Unprotected residential with "one previous slab benefit": units falling in the consumer's
 * highest slab are charged at that slab's rate; all units below it at the previous slab's rate.
 * Consumption in the open-ended top slab gets no benefit (all units at the top rate).
 */
function slabOnePreviousBenefit(units: number, slabs: Slab[]): number {
  if (units <= 0) return 0;
  let idx = slabs.findIndex((s) => s.upTo === null || units <= s.upTo);
  if (idx === -1) idx = slabs.length - 1;
  const top = slabs[idx];
  if (top.upTo === null) return units * top.rate;
  if (idx === 0) return units * top.rate;
  const prevCap = slabs[idx - 1].upTo as number;
  return prevCap * slabs[idx - 1].rate + (units - prevCap) * top.rate;
}

/** All units at the rate of the slab containing the month's total (no previous-slab benefit). */
function slabWhole(units: number, slabs: Slab[]): number {
  if (units <= 0) return 0;
  const s = slabs.find((x) => x.upTo === null || units <= x.upTo) ?? slabs[slabs.length - 1];
  return units * s.rate;
}

function energyCost(units: number, t: CategoryTariff, peakShare?: number): number {
  switch (t.billing) {
    case "slab_marginal":
      return slabMarginal(units, t.slabs);
    case "slab_whole":
      return slabWhole(units, t.slabs);
    case "slab_one_previous_benefit":
      return slabOnePreviousBenefit(units, t.slabs);
    case "time_of_use": {
      const p = peakShare ?? t.defaultPeakShare;
      return units * (p * t.peakRate + (1 - p) * t.offPeakRate);
    }
    case "flat":
      return units * t.rate;
  }
}

export function monthlyBill(
  units: number,
  category: TariffCategory,
  opts: { peakShare?: number; tariffs?: TariffTable } = {},
): MonthlyBill {
  const tariffs = opts.tariffs ?? TARIFFS;
  const u = Math.max(0, units);
  const t = tariffs.residential.categories[effectiveCategory(category)];
  const tx = tariffs.residential.taxesAndSurcharges;
  const energy = energyCost(u, t, opts.peakShare) + u * (tx.fpaPkrPerKwh + (t.surchargePkrPerKwh ?? 0));
  const taxes = energy * ((tx.gstPct + tx.electricityDutyPct) / 100);
  const fixed = u > 0 ? tx.fixedMonthlyPkr : 0;
  return { units: u, energyPkr: energy, taxesPkr: taxes, fixedPkr: fixed, totalPkr: energy + taxes + fixed };
}

/** PKR saved by avoiding the last `kwh` units of a `units` month (marginal, tax-inclusive). */
export function avoidedCostPkr(units: number, kwh: number, category: TariffCategory): number {
  return monthlyBill(units, category).totalPkr - monthlyBill(Math.max(0, units - kwh), category).totalPkr;
}

/** Average tax-inclusive Rs/kWh for a month of `units`. */
export function averageRate(units: number, category: TariffCategory): number {
  if (units <= 0) return 0;
  return monthlyBill(units, category).totalPkr / units;
}

export function tariffStatus(tariffs: TariffTable = TARIFFS): { residential: string; netBilling: string } {
  return { residential: tariffs.residential.status, netBilling: tariffs.netBilling.status };
}
