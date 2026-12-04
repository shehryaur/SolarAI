/**
 * Clean marketplace search results so the prices users see are real, comparable prices for ONE
 * of the item they searched for. Pure: no I/O.
 *  - drops other product types (DC converters, phone cells, power banks, fans …)
 *  - drops bundles ("panel + inverter + stand") and listings without a price
 *  - splits multi-packs ("2 Canadian Solar 585W", "10 pcs") into a per-item price
 *  - drops prices far outside the dated market band for that category and size
 */
import type { MarketListing, PriceCategory, PriceItem } from "@/contracts";

const JUNK: Partial<Record<PriceCategory, RegExp>> = {
  panel_new_tier1: /\b(converter|controller|charger|18650|mah|power ?bank|cell|bracket|stand|structure|cable|mc4|connector|fan|bulb|light|lamp|mini|portable|toy|pump)\b/i,
  panel_used_or_bgrade: /\b(converter|controller|charger|18650|mah|power ?bank|cell|bracket|stand|cable|mc4|fan|bulb|light|lamp|mini|portable|toy|pump)\b/i,
  inverter_hybrid: /\b(stabili[sz]er|cable|fan|bulb|light|charger only|card|board|pcb|kit only|repair|ac\b|toy)\b/i,
  inverter_on_grid: /\b(stabili[sz]er|cable|fan|bulb|light|card|board|pcb|repair|toy)\b/i,
  battery_lithium: /\b(18650|21700|mah|3\.7 ?v|power ?bank|drill|toy|phone|mobile|cell holder|bms only|charger)\b/i,
  battery_tubular: /\b(18650|mah|power ?bank|drill|toy|phone|mobile|car|bike|motorcycle|charger)\b/i,
};

const KIND_WORDS = { panel: /\bpanels?\b|\bplates?\b/i, inverter: /\binverters?\b/i, battery: /\bbatter(y|ies)\b|\blithium\b|\btubular\b/i, stand: /\b(stand|structure|frame|l2)\b/i };
const OWN_KIND: Partial<Record<PriceCategory, keyof typeof KIND_WORDS>> = {
  panel_new_tier1: "panel",
  panel_used_or_bgrade: "panel",
  inverter_hybrid: "inverter",
  inverter_on_grid: "inverter",
  battery_lithium: "battery",
  battery_tubular: "battery",
};

/** True when the title sells several different main components together. */
export function isBundle(title: string, category?: PriceCategory): boolean {
  const own = category ? OWN_KIND[category] : undefined;
  if (!own) return false;
  const others = (Object.keys(KIND_WORDS) as (keyof typeof KIND_WORDS)[]).filter((k) => k !== own && KIND_WORDS[k].test(title));
  // "hybrid inverter with battery support" is fine; "+ battery" / "with 5kWh battery" is a bundle.
  if (others.length === 0) return false;
  if (/\+|&| with | and |combo|package|complete|system|setup/i.test(title)) return true;
  return others.length >= 2;
}

/** Names a different main part and not the one searched ("… Inverter PV8000" in a panel search). */
export function isOtherKind(title: string, category?: PriceCategory): boolean {
  const own = category ? OWN_KIND[category] : undefined;
  if (!own || KIND_WORDS[own].test(title)) return false;
  return (["panel", "inverter", "battery"] as const).some((k) => k !== own && KIND_WORDS[k].test(title));
}

/** Listing size more than 25 % away from the size searched (225 W panel for a 585 W search). */
export function sizeMismatch(l: MarketListing, o: CleanOptions): boolean {
  if (!o.snapshot || !o.targetSize || l.specValue === undefined) return false;
  const size = sizeIn(o.snapshot.unit, l);
  if (!size) return false;
  return Math.abs(size - o.targetSize) / o.targetSize > 0.25;
}

/** "2 Canadian Solar 585W" → 2, "Pack of 4", "10 pcs", "x6" → n. Never confuses the spec ("6kW …") with a count. */
export function quantityFromTitle(title: string): number {
  const t = title.toLowerCase();
  const pats = [
    /^\s*(\d{1,2})\s*(?:x\s*)?(?:pcs|pieces|panels|nos|units|plates)\b/,
    /\b(?:pack|set|lot) of (\d{1,2})\b/,
    /\b(\d{1,2})\s*(?:pcs|pieces|nos|units)\b/,
    /(?:^|\s)x\s*(\d{1,2})\b/,
    /^\s*(\d{1,2})\s+(?!w\b|kw\b|kwh\b|ah\b|v\b|ton\b|kva\b|year|yr|month)[a-z]/,
  ];
  for (const p of pats) {
    const m = t.match(p);
    if (m) {
      const n = Number(m[1]);
      if (n >= 2 && n <= 50) return n;
    }
  }
  return 1;
}

const TIER1 = /\b(longi|jinko|ja ?solar|canadian|trina|risen|astronergy|huawei|sungrow|solis|goodwe|growatt|deye|sma|fronius|byd|pylontech|dyness|catl|hithium|eve)\b/i;
const KNOWN = /\b(inverex|knox|itel|fronus|maxpower|tesla|crown|sako|easun|voltronic|felicity|ziewnic|solarmax|homage|osaka|phoenix|exide|ags|daewoo|narada|vision|osda|hoymiles)\b/i;
export function qualityTier(title: string): 0 | 1 | 2 {
  if (TIER1.test(title)) return 2;
  if (KNOWN.test(title)) return 1;
  return 0;
}

/** Size of the item in the snapshot's unit (W for per_watt, kW for per_kw, kWh for per_kwh). */
function sizeIn(unit: PriceItem["unit"], l: MarketListing, fallback?: number): number | undefined {
  const v = l.specValue;
  const u = l.specUnit;
  if (unit === "per_watt") return u === "W" ? v : u === "kW" && v ? v * 1000 : fallback;
  if (unit === "per_kw") return u === "kW" ? v : u === "W" && v ? v / 1000 : fallback;
  if (unit === "per_kwh") return u === "kWh" ? v : fallback;
  return undefined;
}

export interface CleanOptions {
  category?: PriceCategory;
  /** Dated price band for the category (data/prices-snapshot.json). */
  snapshot?: PriceItem;
  /** Size asked for, in the snapshot unit (e.g. 585 for "585W panel"), used when a title has none. */
  targetSize?: number;
}

/** Plausible per-item price range, or null when we can't tell (keep the listing). */
export function plausibleRange(l: MarketListing, o: CleanOptions): [number, number] | null {
  const snap = o.snapshot;
  if (!snap) return null;
  if (snap.unit === "per_unit" || snap.unit === "per_job") return [snap.lowPkr * 0.5, snap.highPkr * 2];
  const size = sizeIn(snap.unit, l, o.targetSize);
  if (!size || size <= 0) return null;
  // Below ~70 % of the dated low end is almost always bait, used or a part; above 1.8× high is a bundle or typo.
  return [snap.lowPkr * size * 0.7, snap.highPkr * size * 1.8];
}

export function cleanListings(listings: MarketListing[], o: CleanOptions): MarketListing[] {
  const junk = o.category ? JUNK[o.category] : undefined;
  const out: MarketListing[] = [];
  for (const l of listings) {
    if (!l.pricePkr || l.pricePkr <= 0) continue;
    if (junk?.test(l.title)) continue;
    if (isBundle(l.title, o.category)) continue;
    if (isOtherKind(l.title, o.category)) continue;
    if (sizeMismatch(l, o)) continue;
    const quantity = quantityFromTitle(l.title);
    const unitPricePkr = Math.round(l.pricePkr / quantity);
    const cleaned: MarketListing = { ...l, quantity, unitPricePkr, qualityTier: qualityTier(l.title) };
    const range = plausibleRange(cleaned, o);
    if (range && (unitPricePkr < range[0] || unitPricePkr > range[1])) continue;
    out.push(cleaned);
  }
  return out;
}
