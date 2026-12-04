import { z } from "zod";

/** Keys must exist in data/prices-snapshot.json → items[].category. */
export const PriceCategory = z.enum([
  "panel_new_tier1",
  "panel_used_or_bgrade",
  "inverter_on_grid",
  "inverter_hybrid",
  "battery_lithium",
  "battery_tubular",
  "structure_standard",
  "structure_elevated",
  "dc_cable_6mm",
  "dc_cable_4mm",
  "dc_breaker",
  "spd_dc",
  "earthing_kit",
  "installation_labour",
  "net_billing_application",
  "inverter_fan",
  "inverter_ac_1_5ton",
  "generator_petrol_5kva",
]);
export type PriceCategory = z.infer<typeof PriceCategory>;

export const PriceUnit = z.enum(["per_watt", "per_kw", "per_kwh", "per_unit", "per_metre", "per_job"]);
export type PriceUnit = z.infer<typeof PriceUnit>;

export const PriceItem = z.object({
  category: PriceCategory,
  unit: PriceUnit,
  lowPkr: z.number().nonnegative(),
  typicalPkr: z.number().nonnegative(),
  highPkr: z.number().nonnegative(),
  note: z.string().optional(),
});
export type PriceItem = z.infer<typeof PriceItem>;

export const PriceSnapshot = z.object({
  asOf: z.string(), // ISO date
  status: z.enum(["verified", "estimate_pending_manual_check"]),
  currency: z.literal("PKR"),
  sources: z.array(z.object({ name: z.string(), url: z.string().optional(), checkedAt: z.string().optional() })),
  items: z.array(PriceItem),
});
export type PriceSnapshot = z.infer<typeof PriceSnapshot>;

export const MarketListing = z.object({
  source: z.enum(["olx", "fb_marketplace", "fb_marketplace_paste", "daraz", "store", "manual"]),
  title: z.string(),
  pricePkr: z.number().nonnegative().optional(),
  url: z.string().optional(),
  location: z.string().optional(),
  postedAt: z.string().optional(),
  condition: z.enum(["new", "used", "unknown"]).default("unknown"),
  category: PriceCategory.optional(),
  /** Parsed spec if present in title/text: e.g. 585 (W), 6 (kW), 5.12 (kWh). */
  specValue: z.number().optional(),
  specUnit: z.enum(["W", "kW", "kWh", "Ah"]).optional(),
  /** Items in the listing ("2 Canadian Solar 585W" → 2). Set by engine/marketclean. */
  quantity: z.number().int().positive().optional(),
  /** pricePkr ÷ quantity — the comparable price for one item. */
  unitPricePkr: z.number().nonnegative().optional(),
  /** 0 = unknown/generic, 1 = known brand, 2 = tier-1 brand (title-based). */
  qualityTier: z.number().int().min(0).max(2).optional(),
});
export type MarketListing = z.infer<typeof MarketListing>;

export const MarketSourceStatus = z.object({
  name: z.enum(["facebook", "olx", "daraz"]),
  live: z.boolean(),
  count: z.number().int().nonnegative(),
  error: z.string().optional(),
});
export type MarketSourceStatus = z.infer<typeof MarketSourceStatus>;

export const MarketLookupResult = z.object({
  query: z.string(),
  category: PriceCategory.optional(),
  /** true if at least one live marketplace answered with listings. */
  live: z.boolean(),
  listings: z.array(MarketListing),
  sources: z.array(MarketSourceStatus).optional(),
  snapshot: PriceItem.optional(),
  fetchedAt: z.string(),
  error: z.string().optional(),
});
export type MarketLookupResult = z.infer<typeof MarketLookupResult>;
