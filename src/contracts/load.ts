import { z } from "zod";
import { Fraction, Kw, Kwh, Monthly12, Provenance } from "./common";

/** Keys must exist in data/appliances.json. */
export const ApplianceCategory = z.enum([
  "ceiling_fan_old",
  "ceiling_fan_inverter",
  "pedestal_fan",
  "ac_1ton_non_inverter",
  "ac_1_5ton_non_inverter",
  "ac_1ton_inverter",
  "ac_1_5ton_inverter",
  "refrigerator_old",
  "refrigerator_inverter",
  "deep_freezer",
  "water_pump_1hp",
  "water_pump_0_5hp",
  "led_bulb",
  "tube_light",
  "energy_saver",
  "iron",
  "washing_machine",
  "microwave",
  "water_dispenser",
  "led_tv",
  "computer_laptop",
  "computer_desktop",
  "electric_geyser",
  "ups_charging",
  "other",
]);
export type ApplianceCategory = z.infer<typeof ApplianceCategory>;

export const Season = z.enum(["all_year", "summer", "winter"]);
export type Season = z.infer<typeof Season>;

export const ApplianceItem = z.object({
  id: z.string(),
  category: ApplianceCategory,
  label: z.string().optional(), // free text, e.g. "GFC copper fan, drawing room"
  quantity: z.number().int().positive(),
  watts: z.number().positive(),
  wattsSource: Provenance, // "bill_ocr" never valid here; "user" | "table" | ...
  /** Nameplate reading if the vision tool could see one. */
  nameplateWatts: z.number().positive().optional(),
  hoursPerDay: z.number().min(0).max(24),
  season: Season,
  /** Share of this appliance's daily use that happens between ~9am–5pm (solar hours). */
  daytimeShare: Fraction,
  confirmedByUser: z.boolean().default(false),
  /** True when guessed from bill units (no photo, nothing the user said). Shown as "rough estimate". */
  estimated: z.boolean().optional(),
});
export type ApplianceItem = z.infer<typeof ApplianceItem>;

/** Vision tool output for one appliance photo. Category + nameplate only — never a guessed wattage. */
export const ApplianceDetection = z.object({
  category: ApplianceCategory,
  confidence: Fraction,
  quantityVisible: z.number().int().positive().default(1),
  nameplateWatts: z.number().positive().optional(),
  brandModel: z.string().optional(),
  notes: z.string().optional(),
});
export type ApplianceDetection = z.infer<typeof ApplianceDetection>;

export const LoadProfile = z.object({
  appliances: z.array(ApplianceItem),
  /** kWh per month, Jan..Dec. From bill history where present, else appliance model. */
  monthlyKwh: Monthly12,
  monthlyKwhSource: z.enum(["bill", "appliances", "blended"]),
  /** Share of total consumption during solar hours. Drives self-consumption under net billing. */
  daytimeShare: Fraction,
  /** Max simultaneous load estimate — sizes inverter. */
  peakDemandKw: Kw,
  /** kWh needed to ride through one night / load-shedding block on essentials. */
  essentialKwhPerOutage: Kwh,
  annualKwh: Kwh,
});
export type LoadProfile = z.infer<typeof LoadProfile>;

/** A high-ROI swap found by engine/appliances.ts (e.g. old fan → inverter fan). */
export const ApplianceSwap = z.object({
  fromCategory: ApplianceCategory,
  toCategory: ApplianceCategory,
  quantity: z.number().int().positive(),
  costPkr: z.number().nonnegative(),
  kwhSavedPerYear: Kwh,
  pkrSavedPerYear: z.number(),
  paybackMonths: z.number().nonnegative(),
});
export type ApplianceSwap = z.infer<typeof ApplianceSwap>;
