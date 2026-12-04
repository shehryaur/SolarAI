/**
 * The installer's parts list, shared by the Market and Installer tabs.
 *
 * - `partsFromReport` turns an audit's design + job sheet into searchable parts.
 * - `bestOffer` picks the best listing for a part from a market lookup (lowest per-item price,
 *   higher quality tier wins near-ties).
 * - `partsStore` keeps, per part, the best offer from the latest run and the offer the user
 *   accepted. A new run only *proposes*; the list changes when the user accepts.
 * - `watchStore` holds the auto-check setting (every 3 h while the app is open / on next open).
 *
 * Everything lives in this browser's localStorage (per-device convenience). Wrapped in try/catch
 * so private mode / blocked storage just means nothing is remembered.
 */
import type { AuditReport, MarketListing, MarketLookupResult, PriceCategory } from "@/contracts";

export interface Part {
  id: string;
  en: string;
  ur: string;
  qty: number;
  /** What to type into the marketplace search. */
  query: string;
  category?: PriceCategory;
}

export interface Offer {
  title: string;
  source: MarketListing["source"];
  url?: string;
  location?: string;
  unitPricePkr: number;
  qualityTier: number;
  condition: MarketListing["condition"];
  foundAt: string;
}

export interface PartState {
  /** Best offer from the most recent search/run. */
  latest?: Offer;
  /** What the user accepted for the list. */
  accepted?: Offer;
  /** Latest is better than accepted (cheaper at same/better quality, or better quality at same price). */
  improved?: boolean;
  lastRunAt?: string;
}

/** Parts for the recommended system. Empty when there's no solar design yet. */
export function partsFromReport(report: AuditReport | null | undefined): Part[] {
  const d = report?.design;
  const js = report?.jobSheet;
  if (!d || d.panelCount === 0) return [];
  const parts: Part[] = [
    { id: "panel", en: `${d.panelWatt}W solar panel`, ur: `${d.panelWatt} واٹ سولر پینل`, qty: d.panelCount, query: `${d.panelWatt}W solar panel`, category: "panel_new_tier1" },
  ];
  if (d.inverterType !== "none") {
    const kw = Math.max(1, Math.round(d.inverterKw));
    const hybrid = d.inverterType === "hybrid";
    parts.push({
      id: "inverter",
      en: `${kw} kW ${hybrid ? "hybrid" : "on-grid"} inverter`,
      ur: `${kw} کلوواٹ ${hybrid ? "ہائبرڈ" : "آن گرڈ"} انورٹر`,
      qty: 1,
      query: `${kw}kW ${hybrid ? "hybrid" : "on grid"} inverter`,
      category: hybrid ? "inverter_hybrid" : "inverter_on_grid",
    });
  }
  if (d.batteryChemistry === "lithium") {
    const kwh = Math.round(d.batteryKwhNominal * 10) / 10;
    parts.push({ id: "battery", en: `${kwh} kWh lithium battery`, ur: `${kwh} کلوواٹ آور لیتھیم بیٹری`, qty: 1, query: `${kwh}kWh lithium battery`, category: "battery_lithium" });
  } else if (d.batteryChemistry === "tubular") {
    const n = Math.max(1, Math.round(d.batteryKwhNominal / 2.4));
    parts.push({ id: "battery", en: "Tubular battery 200Ah", ur: "ٹیوبلر بیٹری 200Ah", qty: n, query: "tubular battery 200Ah", category: "battery_tubular" });
  }
  parts.push({ id: "structure", en: "Panel stand (L2)", ur: "پینل اسٹینڈ (L2)", qty: d.panelCount, query: "solar panel stand L2 structure", category: "structure_elevated" });
  if (js) {
    parts.push({ id: "dc_cable", en: `DC cable ${js.dcCableMm2} mm²`, ur: `ڈی سی کیبل ${js.dcCableMm2} mm²`, qty: 1, query: `${js.dcCableMm2}mm solar dc cable`, category: js.dcCableMm2 >= 6 ? "dc_cable_6mm" : "dc_cable_4mm" });
    parts.push({ id: "dc_breaker", en: `DC breaker ${js.dcBreakerA}A`, ur: `ڈی سی بریکر ${js.dcBreakerA}A`, qty: 1, query: `${js.dcBreakerA}A dc breaker solar`, category: "dc_breaker" });
    if (js.spdRequired) parts.push({ id: "spd", en: "DC surge protector (SPD)", ur: "ڈی سی سرج پروٹیکٹر", qty: 1, query: "dc spd surge protector solar", category: "spd_dc" });
    parts.push({ id: "earthing", en: "Earthing kit", ur: "ارتھنگ کٹ", qty: 1, query: "earthing kit copper rod", category: "earthing_kit" });
  }
  return parts;
}

/** Best listing for one item: lowest per-item price; a higher quality tier wins within 5%. */
export function bestOffer(result: MarketLookupResult, now = new Date()): Offer | null {
  const priced = result.listings.filter((l) => (l.unitPricePkr ?? l.pricePkr ?? 0) > 0);
  if (!priced.length) return null;
  const score = (l: MarketListing) => (l.unitPricePkr ?? l.pricePkr ?? Infinity) * (1 - 0.05 * (l.qualityTier ?? 0)) * (l.condition === "used" ? 1.15 : 1);
  const best = [...priced].sort((a, b) => score(a) - score(b))[0];
  return {
    title: best.title,
    source: best.source,
    url: best.url,
    location: best.location,
    unitPricePkr: best.unitPricePkr ?? best.pricePkr ?? 0,
    qualityTier: best.qualityTier ?? 0,
    condition: best.condition,
    foundAt: now.toISOString(),
  };
}

/** Is `next` better than `prev`? Cheaper by ≥2 % at same-or-better quality, or better quality for ≤ the same price. */
export function isBetter(next: Offer, prev?: Offer): boolean {
  if (!prev) return true;
  if (next.qualityTier >= prev.qualityTier && next.unitPricePkr <= prev.unitPricePkr * 0.98) return true;
  return next.qualityTier > prev.qualityTier && next.unitPricePkr <= prev.unitPricePkr;
}

const PARTS_KEY = "solarai.parts.v1";
const WATCH_KEY = "solarai.watch.v1";

function readJson<T>(key: string, fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked — nothing remembered */
  }
}

export const partsStore = {
  load: (): Record<string, PartState> => readJson(PARTS_KEY, {}),
  /** Record a run's best offer. The first offer for a part is accepted automatically. */
  record(partId: string, offer: Offer): PartState {
    const all = partsStore.load();
    const cur = all[partId] ?? {};
    const next: PartState = { ...cur, latest: offer, lastRunAt: offer.foundAt };
    if (!cur.accepted) next.accepted = offer;
    next.improved = !!next.accepted && next.accepted !== offer && isBetter(offer, next.accepted);
    all[partId] = next;
    writeJson(PARTS_KEY, all);
    return next;
  },
  /** User accepts the latest offer into the list. */
  accept(partId: string): PartState | undefined {
    const all = partsStore.load();
    const cur = all[partId];
    if (!cur?.latest) return cur;
    all[partId] = { ...cur, accepted: cur.latest, improved: false };
    writeJson(PARTS_KEY, all);
    return all[partId];
  },
};

export interface WatchSettings {
  enabled: boolean;
  lastRunAt?: string;
}
export const WATCH_EVERY_MS = 3 * 60 * 60 * 1000;
export const watchStore = {
  load: (): WatchSettings => readJson(WATCH_KEY, { enabled: false }),
  save: (w: WatchSettings) => writeJson(WATCH_KEY, w),
  isDue: (w: WatchSettings, now = Date.now()) => w.enabled && (!w.lastRunAt || now - Date.parse(w.lastRunAt) >= WATCH_EVERY_MS),
};
