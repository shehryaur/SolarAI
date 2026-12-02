/** Typed access to data/*.json. Pure: JSON is bundled at build time, no I/O at runtime. */
import tariffsJson from "@data/tariffs-2026.json";
import appliancesJson from "@data/appliances.json";
import pricesJson from "@data/prices-snapshot.json";
import { PriceSnapshot, type ApplianceCategory, type PriceCategory, type PriceItem } from "@/contracts";

export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export interface Slab {
  upTo: number | null;
  rate: number;
}
/** surchargePkrPerKwh: per-unit surcharges (e.g. financing-cost surcharge), taxed like energy. */
export type CategoryTariff = { surchargePkrPerKwh?: number } & (
  | { billing: "slab_marginal"; slabs: Slab[] } // telescopic
  | { billing: "slab_whole"; slabs: Slab[] } // all units at the slab the total falls in
  | { billing: "slab_one_previous_benefit"; slabs: Slab[] }
  | { billing: "time_of_use"; peakRate: number; offPeakRate: number; defaultPeakShare: number }
  | { billing: "flat"; rate: number }
);

export interface TariffTable {
  asOf: string;
  netBilling: {
    status: string;
    naeppPkrPerKwh: number;
    napppLegacyPkrPerKwh: number;
    capacityCapMultipleOfSanctionedLoad: number;
    requiresThreePhase: boolean;
    directDiscoApprovalMaxKw: number;
    agreementYears: number;
    refs: Record<"netBilling" | "grandfathering" | "discoApproval" | "naepp", string>;
  };
  residential: {
    status: string;
    source?: string;
    protectedMaxUnitsFor6Months: number;
    protectedMaxSanctionedLoadKw?: number;
    touRequiredAtSanctionedLoadKw: number;
    taxesAndSurcharges: {
      gstPct: number;
      electricityDutyPct: number;
      fpaPkrPerKwh: number;
      fixedMonthlyPkr: number;
    };
    categories: Record<"residential_protected" | "residential_unprotected" | "residential_tou" | "commercial", CategoryTariff>;
  };
}

export interface ApplianceSpec {
  en: string;
  ur: string;
  wattsMin: number;
  watts: number;
  wattsMax: number;
  dutyCycle: number;
  swapTo?: ApplianceCategory;
  swapCostPkr?: number;
}

export const TARIFFS = tariffsJson as unknown as TariffTable;
export const APPLIANCES = appliancesJson.items as unknown as Record<ApplianceCategory, ApplianceSpec>;
export const APPLIANCE_TABLE_STATUS = appliancesJson.status;

/** Parsed once; throws at import if the other builder breaks the schema (caught by tests). */
export const DEFAULT_PRICES: PriceSnapshot = PriceSnapshot.parse(pricesJson);

export function priceOf(snapshot: PriceSnapshot, category: PriceCategory): PriceItem {
  const item = snapshot.items.find((i) => i.category === category);
  if (!item) throw new Error(`price snapshot missing category ${category}`);
  return item;
}
