import { z } from "zod";
import { Fraction, Kw, Kwh, Msg, Pkr } from "./common";

export const ScenarioKind = z.enum([
  "status_quo", // keep paying the grid (+ generator if owned)
  "appliance_swaps_only", // fix fans/lights first, no solar
  "on_grid_net_billing", // on-grid inverter, export at NAEPP (Rs 8.13)
  "hybrid_tubular", // hybrid inverter + lead-acid tubular bank
  "hybrid_lithium", // hybrid inverter + LiFePO4
  "generator_only", // buy/keep generator for outages, no solar
]);
export type ScenarioKind = z.infer<typeof ScenarioKind>;

export const BatteryChemistry = z.enum(["none", "tubular", "lithium"]);
export type BatteryChemistry = z.infer<typeof BatteryChemistry>;

export const SystemDesign = z.object({
  pvKw: Kw,
  panelWatt: z.number().positive(),
  panelCount: z.number().int().nonnegative(),
  inverterKw: Kw,
  inverterType: z.enum(["none", "on_grid", "hybrid"]),
  batteryChemistry: BatteryChemistry,
  batteryKwhNominal: Kwh,
  batteryKwhUsable: Kwh,
  tiltDeg: z.number(),
  azimuthDeg: z.number(),
});
export type SystemDesign = z.infer<typeof SystemDesign>;

/** NEPRA 2026 / DISCO rule evaluation (engine/nepra2026.ts). */
export const RuleCheck = z.object({
  code: z.enum([
    "NET_BILLING_THREE_PHASE_REQUIRED",
    "NET_BILLING_CAP_SANCTIONED_LOAD",
    "DISCO_DIRECT_APPROVAL_25KW",
    "LEGACY_NET_METERING_GRANDFATHERED",
    "EXPORT_RATE_NAEPP",
    "TOU_METER_REQUIRED",
    "PROTECTED_STATUS_AT_RISK",
    "SANCTIONED_LOAD_EXTENSION_NEEDED",
  ]),
  severity: z.enum(["block", "warn", "info"]),
  message: Msg,
  /** e.g. "S.R.O. 251(I)/2026 reg. X" — must point into docs/sources. */
  sourceRef: z.string(),
});
export type RuleCheck = z.infer<typeof RuleCheck>;

export const ScenarioResult = z.object({
  kind: ScenarioKind,
  feasible: z.boolean(),
  design: SystemDesign.optional(),
  capexPkr: Pkr,
  /** Recurring costs per year: fuel, maintenance, amortised battery replacement. */
  annualCostsPkr: Pkr,
  /** Grid bill avoided + export credit − annual costs, vs status_quo. */
  annualNetSavingsPkr: Pkr,
  paybackYears: z.number().nonnegative().nullable(), // null = never pays back
  paybackDays: z.number().int().nonnegative().nullable(),
  tenYearNetPkr: Pkr,
  energy: z.object({
    pvGenerationKwh: Kwh,
    selfConsumedKwh: Kwh,
    exportedKwh: Kwh,
    gridImportKwh: Kwh,
    selfConsumptionRatio: Fraction,
    outageHoursCoveredPerDay: z.number().min(0).max(24),
  }),
  annualGridBillBeforePkr: Pkr,
  annualGridBillAfterPkr: Pkr,
  exportCreditPkr: Pkr,
  assumptions: z.array(z.string()),
  warnings: z.array(Msg),
});
export type ScenarioResult = z.infer<typeof ScenarioResult>;

/** How the recommendation relates to the user's budget (only when a budget was given). */
export const BudgetFit = z.object({
  budgetPkr: Pkr,
  /** The recommended option's upfront cost is within budget (5% slack). */
  fits: z.boolean(),
  /** Best option if money were no object, and what it costs. */
  unconstrainedBest: ScenarioKind,
  unconstrainedCapexPkr: Pkr,
  /** How much more the unconstrained best needs (0 if it fits). */
  shortfallPkr: Pkr,
  /** Do the affordable step now (swaps / smaller system), add solar or batteries later. */
  phased: z.boolean(),
  note: Msg,
});
export type BudgetFit = z.infer<typeof BudgetFit>;

export const Recommendation = z.object({
  best: ScenarioKind,
  /** Ordered: best first. */
  ranking: z.array(ScenarioKind),
  rationale: Msg,
  /** Doing the swaps before solar shrinks the system — engine computes the combined option. */
  doSwapsFirst: z.boolean(),
  budget: BudgetFit.optional(),
});
export type Recommendation = z.infer<typeof Recommendation>;
