import { z } from "zod";
import { Msg } from "./common";
import { MarketListing } from "./market";

export const QuoteItemKind = z.enum([
  "panel",
  "inverter",
  "battery",
  "structure",
  "dc_cable",
  "ac_cable",
  "dc_breaker",
  "ac_breaker",
  "spd",
  "earthing",
  "installation",
  "net_billing_fee",
  "other",
]);
export type QuoteItemKind = z.infer<typeof QuoteItemKind>;

export const QuoteLineItem = z.object({
  kind: QuoteItemKind,
  brand: z.string().optional(),
  model: z.string().optional(),
  quantity: z.number().positive().default(1),
  unitPricePkr: z.number().nonnegative().optional(),
  totalPricePkr: z.number().nonnegative().optional(),
  spec: z
    .object({
      watts: z.number().positive().optional(), // panel W
      kw: z.number().positive().optional(), // inverter kW
      kwh: z.number().positive().optional(), // battery kWh
      ah: z.number().positive().optional(),
      volts: z.number().positive().optional(),
      cableMm2: z.number().positive().optional(),
      ratingA: z.number().positive().optional(),
      grade: z.string().optional(), // "A", "B", "Tier-1", "N-type"…
    })
    .default({}),
  rawText: z.string().optional(),
});
export type QuoteLineItem = z.infer<typeof QuoteLineItem>;

/** An installer quote OR a used listing (OLX / pasted FB Marketplace ad / screenshot). */
export const Quote = z.object({
  source: z.enum(["installer_quote", "olx_listing", "fb_marketplace_paste", "manual"]),
  items: z.array(QuoteLineItem),
  totalPkr: z.number().nonnegative().optional(),
  rawText: z.string().optional(),
  listing: MarketListing.optional(),
});
export type Quote = z.infer<typeof Quote>;

export const QuoteFinding = z.object({
  code: z.string(), // e.g. "MISSING_DC_SPD", "CABLE_UNDERSIZED", "PRICE_TOO_LOW_BGRADE"
  severity: z.enum(["critical", "warning", "info"]),
  itemIndex: z.number().int().nonnegative().optional(),
  message: Msg,
});
export type QuoteFinding = z.infer<typeof QuoteFinding>;

export const QuoteAudit = z.object({
  findings: z.array(QuoteFinding),
  price: z.object({
    quotedPkr: z.number().nonnegative().optional(),
    marketLowPkr: z.number().nonnegative().optional(),
    marketHighPkr: z.number().nonnegative().optional(),
    verdict: z.enum(["suspiciously_low", "fair", "overpriced", "unknown"]),
  }),
  /** 0–100; 100 = no safety findings. */
  safetyScore: z.number().min(0).max(100),
  /** Must agree with the agent's SystemDesign if one exists. */
  matchesDesign: z.boolean().optional(),
});
export type QuoteAudit = z.infer<typeof QuoteAudit>;
