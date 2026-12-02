import pricesRaw from "@data/prices-snapshot.json";
import {
  PriceSnapshot,
  type LookupMarket,
  type MarketListing,
  type MarketLookupResult,
  type PriceCategory,
  type PriceItem,
} from "@/contracts";

const MARKET_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_OLX_TIMEOUT_MS = 4000;

interface CacheEntry {
  value: MarketLookupResult;
  expiresAt: number;
}

const marketCache = new Map<string, CacheEntry>();

let cachedSnapshot: PriceSnapshot | null = null;

export function getPriceSnapshot(): PriceSnapshot {
  if (!cachedSnapshot) {
    cachedSnapshot = PriceSnapshot.parse(pricesRaw);
  }
  return cachedSnapshot;
}

export function inferPriceCategory(query: string): PriceCategory | undefined {
  const q = query.toLowerCase();
  if (q.includes("used") || q.includes("b-grade") || q.includes("b grade") || q.includes("second hand")) {
    return "panel_used_or_bgrade";
  }
  if (q.includes("fan") || q.includes("bldc") || q.includes("khurshid") || q.includes("gfc")) {
    return "inverter_fan";
  }
  if (q.includes("lithium") || q.includes("lifepo4") || q.includes("dyness") || q.includes("pylontech")) {
    return "battery_lithium";
  }
  if (q.includes("tubular") || q.includes("tx-1800") || q.includes("tx-2500") || q.includes("battery")) {
    return "battery_tubular";
  }
  if (q.includes("hybrid") || q.includes("nitrox") || q.includes("veyron") || q.includes("fronus")) {
    return "inverter_hybrid";
  }
  if (q.includes("on-grid") || q.includes("ongrid") || q.includes("inverter")) {
    return "inverter_on_grid";
  }
  if (q.includes("elevated") || q.includes("girder")) {
    return "structure_elevated";
  }
  if (q.includes("structure") || q.includes("stand") || q.includes("l2")) {
    return "structure_standard";
  }
  if (q.includes("6mm") || q.includes("cable")) {
    return "dc_cable_6mm";
  }
  if (q.includes("4mm")) {
    return "dc_cable_4mm";
  }
  if (q.includes("spd") || q.includes("surge")) {
    return "spd_dc";
  }
  if (q.includes("breaker") || q.includes("mcb")) {
    return "dc_breaker";
  }
  if (q.includes("earth")) {
    return "earthing_kit";
  }
  if (q.includes("generator") || q.includes("kva")) {
    return "generator_petrol_5kva";
  }
  if (q.includes("ac") || q.includes("ton")) {
    return "inverter_ac_1_5ton";
  }
  if (q.includes("panel") || q.includes("solar") || q.includes("longi") || q.includes("jinko") || q.includes("canadian")) {
    return "panel_new_tier1";
  }
  return undefined;
}

function findSnapshotItem(category?: PriceCategory): PriceItem | undefined {
  if (!category) return undefined;
  return getPriceSnapshot().items.find((i) => i.category === category);
}

function extractSpecFromTitle(title: string): { specValue?: number; specUnit?: "W" | "kW" | "kWh" | "Ah" } {
  const wMatch = title.match(/\b(\d{3,4})\s*(?:w|watt|watts)\b/i);
  if (wMatch) return { specValue: Number(wMatch[1]), specUnit: "W" };
  const kwMatch = title.match(/\b(\d+(?:\.\d+)?)\s*(?:kw)\b/i);
  if (kwMatch) return { specValue: Number(kwMatch[1]), specUnit: "kW" };
  const kwhMatch = title.match(/\b(\d+(?:\.\d+)?)\s*(?:kwh)\b/i);
  if (kwhMatch) return { specValue: Number(kwhMatch[1]), specUnit: "kWh" };
  const ahMatch = title.match(/\b(\d{2,3})\s*(?:ah)\b/i);
  if (ahMatch) return { specValue: Number(ahMatch[1]), specUnit: "Ah" };
  return {};
}

function parseOlxHtmlListings(html: string, category?: PriceCategory): MarketListing[] {
  const listings: MarketListing[] = [];
  const seenTitles = new Set<string>();

  // Strategy 1: JSON-LD ItemList / Product entries if present
  const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = ldRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1]) as {
        itemListElement?: Array<{
          item?: {
            name?: string;
            url?: string;
            offers?: { price?: string | number };
          };
          name?: string;
          url?: string;
        }>;
      };
      const items = parsed.itemListElement ?? [];
      for (const el of items) {
        const item = el.item ?? el;
        const title = typeof item.name === "string" ? item.name.trim() : "";
        if (!title || seenTitles.has(title)) continue;
        seenTitles.add(title);
        const rawPrice = "offers" in item && item.offers ? item.offers.price : undefined;
        const priceNum = typeof rawPrice === "number" ? rawPrice : typeof rawPrice === "string" ? Number(rawPrice.replace(/[^0-9.]/g, "")) : undefined;
        const spec = extractSpecFromTitle(title);
        listings.push({
          source: "olx",
          title,
          pricePkr: priceNum && Number.isFinite(priceNum) && priceNum > 0 ? priceNum : undefined,
          url: typeof item.url === "string" ? item.url : undefined,
          condition: title.toLowerCase().includes("used") ? "used" : "unknown",
          category,
          ...spec,
        });
        if (listings.length >= 8) return listings;
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return listings;
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeout, external]);
  }
  return timeout;
}

/**
 * Best-effort live OLX Pakistan lookup with strict timeout and guaranteed fallback
 * to `data/prices-snapshot.json`. Never throws.
 */
export const lookupMarket: LookupMarket = async (query, opts) => {
  const trimmed = query.trim();
  const category = opts?.category ?? inferPriceCategory(trimmed);
  const snapshotItem = findSnapshotItem(category);
  const cacheKey = `${trimmed.toLowerCase()}::${category ?? "any"}`;

  const cached = marketCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const timeoutMs = Math.min(6000, Math.max(800, opts?.timeoutMs ?? DEFAULT_OLX_TIMEOUT_MS));
  const fetchedAt = new Date().toISOString();

  if (!trimmed) {
    return {
      query: trimmed,
      category,
      live: false,
      listings: [],
      snapshot: snapshotItem,
      fetchedAt,
      error: "Empty query; returned snapshot benchmark.",
    };
  }

  try {
    const slug = encodeURIComponent(trimmed.toLowerCase().replace(/\s+/g, "-"));
    const url = `https://www.olx.com.pk/items/q-${slug}`;
    const res = await fetch(url, {
      signal: combineSignals(timeoutMs, opts?.signal),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    if (!res.ok) {
      const result: MarketLookupResult = {
        query: trimmed,
        category,
        live: false,
        listings: [],
        snapshot: snapshotItem,
        fetchedAt,
        error: `OLX returned HTTP ${res.status}; using verified 2026 market snapshot.`,
      };
      return result;
    }

    const html = await res.text();
    const listings = parseOlxHtmlListings(html, category);
    const live = listings.length > 0;
    const result: MarketLookupResult = {
      query: trimmed,
      category,
      live,
      listings,
      snapshot: snapshotItem,
      fetchedAt,
      error: live ? undefined : "OLX returned no structured listings; using verified 2026 market snapshot.",
    };
    if (live) {
      marketCache.set(cacheKey, { value: result, expiresAt: Date.now() + MARKET_CACHE_TTL_MS });
    }
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network error";
    return {
      query: trimmed,
      category,
      live: false,
      listings: [],
      snapshot: snapshotItem,
      fetchedAt,
      error: `OLX lookup failed (${message}); using verified 2026 market snapshot.`,
    };
  }
};
