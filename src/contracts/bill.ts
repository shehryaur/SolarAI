import { z } from "zod";
import { Fraction, Kw, Kwh, Msg, Pkr, YearMonth } from "./common";

export const Disco = z.enum([
  "IESCO",
  "LESCO",
  "GEPCO",
  "FESCO",
  "MEPCO",
  "PESCO",
  "HESCO",
  "SEPCO",
  "QESCO",
  "TESCO",
  "HAZECO",
  "KE",
]);
export type Disco = z.infer<typeof Disco>;

/** Keys must exist in data/tariffs-2026.json → residential.categories. */
export const TariffCategory = z.enum([
  "residential_protected", // ≤200 units for 6 consecutive months
  "residential_unprotected",
  "residential_tou", // sanctioned load ≥5 kW → time-of-use meter
  "commercial",
  "unknown",
]);
export type TariffCategory = z.infer<typeof TariffCategory>;

export const MeterPhase = z.enum(["single", "three", "unknown"]);
export type MeterPhase = z.infer<typeof MeterPhase>;

export const MonthlyUsage = z.object({
  month: YearMonth,
  units: Kwh,
  peakUnits: Kwh.optional(),
  offPeakUnits: Kwh.optional(),
  billAmountPkr: Pkr.optional(),
  paidPkr: Pkr.optional(),
});
export type MonthlyUsage = z.infer<typeof MonthlyUsage>;

/** Structured bill. Produced by the vision tool, then confirmed/edited by the user. */
export const Bill = z.object({
  disco: Disco,
  /** Only last 4 digits are kept — never store the full reference number. */
  referenceLast4: z.string().regex(/^\d{4}$/).optional(),
  billingMonth: YearMonth,
  tariffCategory: TariffCategory,
  tariffCode: z.string().optional(), // raw code printed on bill, e.g. "A-1a(01)"
  phase: MeterPhase,
  sanctionedLoadKw: Kw,
  connectedLoadKw: Kw.optional(),
  readingDays: z.number().int().positive().optional(),
  currentUnits: Kwh,
  peakUnits: Kwh.optional(),
  offPeakUnits: Kwh.optional(),
  amountPayablePkr: Pkr.optional(),
  /** Up to 12 previous months as printed on the bill. */
  history: z.array(MonthlyUsage).max(13),
  /** Existing net-metering (pre 9 Feb 2026) — grandfathered under S.R.O. 547(I)/2026. */
  existingNetMetering: z.boolean().default(false),
});
export type Bill = z.infer<typeof Bill>;

export const BillField = z.enum([
  "disco",
  "billingMonth",
  "tariffCategory",
  "phase",
  "sanctionedLoadKw",
  "currentUnits",
  "peakUnits",
  "offPeakUnits",
  "amountPayablePkr",
  "history",
]);
export type BillField = z.infer<typeof BillField>;

/** Raw output of the bill-reading vision tool. Partial on purpose: blurry bills are normal. */
export const BillExtraction = z.object({
  bill: Bill.partial().extend({ history: z.array(MonthlyUsage).max(13).default([]) }),
  fieldConfidence: z.partialRecord(BillField, Fraction),
  unreadableFields: z.array(BillField).default([]),
  notes: z.array(z.string()).default([]),
});
export type BillExtraction = z.infer<typeof BillExtraction>;

/** Deterministic cross-check: recompute printed amount from units + tariff. */
export const BillCheck = z.object({
  status: z.enum(["ok", "low_confidence", "mismatch", "not_checkable"]),
  printedAmountPkr: Pkr.optional(),
  recomputedAmountPkr: Pkr.optional(),
  deltaPct: z.number().optional(),
  issues: z.array(z.string()),
});
export type BillCheck = z.infer<typeof BillCheck>;

/** Plain-language read-out of a bill (engine/billsummary.ts). Months are "YYYY-MM". */
export const BillSummary = z.object({
  month: z.string(),
  units: z.number().nonnegative(),
  amountPkr: z.number().nonnegative().optional(),
  avgUnits: z.number().nonnegative(),
  months: z.array(z.object({ month: z.string(), units: z.number().nonnegative() })).max(13),
  highest: z.object({ month: z.string(), units: z.number().nonnegative() }),
  lowest: z.object({ month: z.string(), units: z.number().nonnegative() }),
  /** Summer (Jun–Aug) average ÷ winter (Dec–Feb) average, when both are known. */
  summerToWinter: z.number().nonnegative().optional(),
  /** Peak / off-peak split — only TOU meters print it. */
  tou: z.object({ peakUnits: z.number().nonnegative(), offPeakUnits: z.number().nonnegative(), peakShare: z.number().min(0).max(1) }).optional(),
  /** Unprotected slab cliff: using `unitsToCut` fewer units drops every unit to a cheaper slab. */
  slab: z.object({ ratePkr: z.number(), lowerRatePkr: z.number().optional(), unitsToCut: z.number().int().nonnegative().optional(), savePkr: z.number().nonnegative().optional() }).optional(),
  /** Today's evening peak window (typical NEPRA schedule by season), e.g. "18:00–22:00". */
  peakWindow: z.string(),
  best: Msg,
  avoid: Msg,
  tips: z.array(Msg).max(4),
});
export type BillSummary = z.infer<typeof BillSummary>;
