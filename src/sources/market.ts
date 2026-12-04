import pricesRaw from "@data/prices-snapshot.json";
import { cleanListings } from "@/engine/marketclean";
import {
  PriceSnapshot,
  type LookupMarket,
  type MarketListing,
  type MarketLookupResult,
  type MarketSourceStatus,
  type PriceCategory,
  type PriceItem,
} from "@/contracts";

const MARKET_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4500;

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Verified Facebook Marketplace city page IDs in Pakistan that return PKR listings without auth. */
const FB_PK_CITY_IDS: Record<string, string> = {
  islamabad: "111501225536407",
  rawalpindi: "110855035610007",
  lahore: "108104849224069",
};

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

function inferCondition(title: string, defaultCond: MarketListing["condition"] = "unknown"): MarketListing["condition"] {
  const t = title.toLowerCase();
  if (/\b(used|second hand|2nd hand|old|pre-owned)\b/.test(t)) return "used";
  if (/\b(brand new|box pack|sealed|new|warranty)\b/.test(t)) return "new";
  return defaultCond;
}

function sanitizeSafeUrl(raw: unknown, allowedHosts: string[]): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const candidate = raw.startsWith("//") ? `https:${raw}` : raw;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return undefined;
    if (!allowedHosts.includes(parsed.hostname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function parseOlxHtmlListings(html: string, category?: PriceCategory): MarketListing[] {
  const listings: MarketListing[] = [];
  const seenTitles = new Set<string>();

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
        const priceNum =
          typeof rawPrice === "number"
            ? rawPrice
            : typeof rawPrice === "string"
              ? Number(rawPrice.replace(/[^0-9.]/g, ""))
              : undefined;
        const spec = extractSpecFromTitle(title);
        listings.push({
          source: "olx",
          title,
          pricePkr: priceNum && Number.isFinite(priceNum) && priceNum > 100 ? Math.round(priceNum) : undefined,
          url: sanitizeSafeUrl(item.url, ["www.olx.com.pk", "olx.com.pk"]),
          condition: inferCondition(title),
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

interface FbRawProduct {
  __typename?: string;
  id?: string;
  marketplace_listing_title?: string;
  listing_price?: {
    formatted_amount?: string;
    amount?: string | number;
  };
  location?: {
    reverse_geocode?: {
      city?: string;
      state?: string;
      city_page?: {
        display_name?: string;
      };
    };
  };
  creation_time?: number;
}

function collectFbProducts(node: unknown, out: FbRawProduct[], depth = 0): void {
  if (depth > 30 || !node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) collectFbProducts(child, out, depth + 1);
    return;
  }
  const rec = node as Record<string, unknown>;
  if (rec.__typename === "GroupCommerceProductItem" && typeof rec.marketplace_listing_title === "string") {
    out.push(rec as unknown as FbRawProduct);
  }
  for (const val of Object.values(rec)) {
    if (val && typeof val === "object") collectFbProducts(val, out, depth + 1);
  }
}

export function parseFbMarketplaceHtml(html: string, category?: PriceCategory): MarketListing[] {
  const rawItems: FbRawProduct[] = [];
  const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    const body = match[1]?.trim();
    if (!body || !body.includes("GroupCommerceProductItem") || !body.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(body);
      collectFbProducts(parsed, rawItems);
    } catch {
      // Ignore non-JSON script blocks
    }
  }

  const listings: MarketListing[] = [];
  const seenIds = new Set<string>();

  for (const item of rawItems) {
    const id = typeof item.id === "string" && /^\d+$/.test(item.id) ? item.id : undefined;
    const title = item.marketplace_listing_title?.replace(/\s+/g, " ").trim() ?? "";
    if (!title) continue;
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);

    const formatted = item.listing_price?.formatted_amount?.trim() ?? "";
    const locName =
      item.location?.reverse_geocode?.city_page?.display_name?.trim() ||
      [item.location?.reverse_geocode?.city, item.location?.reverse_geocode?.state]
        .filter((x) => x && x !== "Pakistan")
        .join(", ");

    // Only keep Pakistani PKR listings; reject US/international fallback results ($ / California etc.)
    const isPkr = /^(PKR|Rs\.?)\s*[\d,]/i.test(formatted);
    const isPakistanLoc = /pakistan/i.test(item.location?.reverse_geocode?.city_page?.display_name ?? "");
    if (!isPkr && !isPakistanLoc) continue;
    if (/^\$/.test(formatted)) continue;

    const rawAmt = item.listing_price?.amount;
    const numAmt = typeof rawAmt === "number" ? rawAmt : typeof rawAmt === "string" ? Number(rawAmt) : NaN;
    // Ignore Rs 0 / Rs 1 seller placeholder prices
    const pricePkr = Number.isFinite(numAmt) && numAmt > 100 ? Math.round(numAmt) : undefined;
    const postedAt =
      typeof item.creation_time === "number" && item.creation_time > 1_500_000_000 && item.creation_time < 2_500_000_000
        ? new Date(item.creation_time * 1000).toISOString().slice(0, 10)
        : undefined;

    const spec = extractSpecFromTitle(title);
    listings.push({
      source: "fb_marketplace",
      title,
      pricePkr,
      url: id ? `https://www.facebook.com/marketplace/item/${id}` : undefined,
      location: locName || "Pakistan",
      postedAt,
      condition: inferCondition(title),
      category,
      ...spec,
    });
  }

  return listings;
}

interface DarazRawItem {
  name?: string;
  price?: string | number;
  priceShow?: string;
  itemUrl?: string;
  location?: string;
}

export function parseDarazCatalogJson(json: unknown, category?: PriceCategory): MarketListing[] {
  if (!json || typeof json !== "object") return [];
  const mods = (json as { mods?: { listItems?: DarazRawItem[] } }).mods;
  const items = Array.isArray(mods?.listItems) ? mods.listItems : [];
  const listings: MarketListing[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const title = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim() : "";
    if (!title || seen.has(title)) continue;
    seen.add(title);

    const rawPrice = item.price ?? item.priceShow;
    const priceNum =
      typeof rawPrice === "number"
        ? rawPrice
        : typeof rawPrice === "string"
          ? Number(rawPrice.replace(/[^0-9.]/g, ""))
          : NaN;

    const pricePkr = Number.isFinite(priceNum) && priceNum > 100 ? Math.round(priceNum) : undefined;
    if (!pricePkr) continue;

    const url = sanitizeSafeUrl(item.itemUrl, ["www.daraz.pk", "daraz.pk"]);
    const spec = extractSpecFromTitle(title);
    listings.push({
      source: "daraz",
      title,
      pricePkr,
      url,
      location: typeof item.location === "string" && item.location.trim() ? item.location.trim() : "Pakistan",
      condition: inferCondition(title, "new"),
      category,
      ...spec,
    });
  }

  return listings;
}

function scoreRelevance(listing: MarketListing, queryTokens: string[], cityLower?: string): number {
  const titleLower = listing.title.toLowerCase();
  let score = 0;
  for (const tok of queryTokens) {
    if (titleLower.includes(tok)) score += 2;
  }
  if (listing.pricePkr !== undefined) score += 0.6;
  // Same-city listings first: FB city pages leak other cities (Lahore page returns many Islamabad posts).
  if (cityLower && listing.location?.toLowerCase().includes(cityLower)) score += 2;
  return score;
}

function rankAndMergeListings(
  groups: MarketListing[][],
  query: string,
  city?: string,
  maxTotal = 12,
): MarketListing[] {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const cityLower = city?.trim().toLowerCase() || undefined;

  const sorted = groups.map((g) =>
    [...g].sort((a, b) => scoreRelevance(b, tokens, cityLower) - scoreRelevance(a, tokens, cityLower)),
  );

  const merged: MarketListing[] = [];
  const seen = new Set<string>();
  let idx = 0;

  while (merged.length < maxTotal) {
    let addedInRound = false;
    for (const g of sorted) {
      if (idx < g.length) {
        const item = g[idx];
        const key = `${item.source}:${item.url ?? item.title.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(item);
        }
        addedInRound = true;
        if (merged.length >= maxTotal) break;
      }
    }
    if (!addedInRound) break;
    idx++;
  }

  return merged;
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeout, external]);
  }
  return timeout;
}

async function fetchOlx(
  query: string,
  category: PriceCategory | undefined,
  signal: AbortSignal,
): Promise<{ status: MarketSourceStatus; listings: MarketListing[] }> {
  const slug = encodeURIComponent(
    query
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "solar",
  );
  const url = `https://www.olx.com.pk/items/q-${slug}`;
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) {
      return {
        status: {
          name: "olx",
          live: false,
          count: 0,
          error:
            res.status === 503 || res.status === 403
              ? `OLX security check blocked automated fetch (HTTP ${res.status})`
              : `OLX returned HTTP ${res.status}`,
        },
        listings: [],
      };
    }
    const html = await res.text();
    if (html.includes("hb-challenge") || html.includes("Security check | OLX")) {
      return {
        status: { name: "olx", live: false, count: 0, error: "OLX security challenge active" },
        listings: [],
      };
    }
    const listings = parseOlxHtmlListings(html, category);
    return {
      status: {
        name: "olx",
        live: listings.length > 0,
        count: listings.length,
        error: listings.length ? undefined : "OLX returned no structured listings",
      },
      listings,
    };
  } catch (err) {
    return {
      status: {
        name: "olx",
        live: false,
        count: 0,
        error: `OLX lookup failed (${err instanceof Error ? err.message : "Network error"})`,
      },
      listings: [],
    };
  }
}

async function fetchFacebookMarketplace(
  query: string,
  city: string | undefined,
  category: PriceCategory | undefined,
  signal: AbortSignal,
): Promise<{ status: MarketSourceStatus; listings: MarketListing[] }> {
  const cleanCity = city?.replace(/[^a-zA-Z\s-]/g, "").trim();
  const cityKey = cleanCity?.toLowerCase();
  const cityId = cityKey && FB_PK_CITY_IDS[cityKey] ? FB_PK_CITY_IDS[cityKey] : "islamabad";
  const fbQuery =
    cleanCity && !FB_PK_CITY_IDS[cityKey ?? ""] && !query.toLowerCase().includes(cleanCity.toLowerCase())
      ? `${query} ${cleanCity}`
      : query;

  const url = `https://www.facebook.com/marketplace/${cityId}/search?query=${encodeURIComponent(fbQuery)}`;
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Mode": "navigate",
      },
    });
    if (!res.ok) {
      return {
        status: { name: "facebook", live: false, count: 0, error: `Facebook Marketplace HTTP ${res.status}` },
        listings: [],
      };
    }
    const html = await res.text();
    const listings = parseFbMarketplaceHtml(html, category);
    return {
      status: {
        name: "facebook",
        live: listings.length > 0,
        count: listings.length,
        error: listings.length ? undefined : "No Pakistan listings matched on Facebook Marketplace",
      },
      listings,
    };
  } catch (err) {
    return {
      status: {
        name: "facebook",
        live: false,
        count: 0,
        error: `Facebook lookup failed (${err instanceof Error ? err.message : "Network error"})`,
      },
      listings: [],
    };
  }
}

async function fetchDaraz(
  query: string,
  category: PriceCategory | undefined,
  signal: AbortSignal,
): Promise<{ status: MarketSourceStatus; listings: MarketListing[] }> {
  const url = `https://www.daraz.pk/catalog/?ajax=true&q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json,text/plain,*/*",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) {
      return {
        status: { name: "daraz", live: false, count: 0, error: `Daraz returned HTTP ${res.status}` },
        listings: [],
      };
    }
    const json = (await res.json().catch(() => null)) as unknown;
    const listings = parseDarazCatalogJson(json, category);
    return {
      status: {
        name: "daraz",
        live: listings.length > 0,
        count: listings.length,
        error: listings.length ? undefined : "No listings matched on Daraz",
      },
      listings,
    };
  } catch (err) {
    return {
      status: {
        name: "daraz",
        live: false,
        count: 0,
        error: `Daraz lookup failed (${err instanceof Error ? err.message : "Network error"})`,
      },
      listings: [],
    };
  }
}

/**
 * Live Pakistani marketplace lookup across OLX Pakistan, Facebook Marketplace, and Daraz.pk
 * with strict timeout and fallback to `data/prices-snapshot.json`. Never throws.
 */
export const lookupMarket: LookupMarket = async (query, opts) => {
  const trimmed = query.trim();
  const city = opts?.city?.trim() || undefined;
  const category = opts?.category ?? inferPriceCategory(trimmed);
  const snapshotItem = findSnapshotItem(category);
  const cacheKey = `${trimmed.toLowerCase()}::${city?.toLowerCase() ?? "pk"}::${category ?? "any"}`;

  const cached = marketCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const timeoutMs = Math.min(8000, Math.max(800, opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS));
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

  const signal = combineSignals(timeoutMs, opts?.signal);
  const [olxRes, fbRes, darazRes] = await Promise.all([
    fetchOlx(trimmed, category, signal),
    fetchFacebookMarketplace(trimmed, city, category, signal),
    fetchDaraz(trimmed, category, signal),
  ]);

  const sources: MarketSourceStatus[] = [fbRes.status, olxRes.status, darazRes.status];
  // Drop other products, bundles, unpriced and implausible listings; price multi-packs per item.
  const q = extractSpecFromTitle(trimmed);
  const unit = snapshotItem?.unit;
  const targetSize =
    q.specValue === undefined
      ? undefined
      : unit === "per_watt"
        ? q.specUnit === "kW" ? q.specValue * 1000 : q.specUnit === "W" ? q.specValue : undefined
        : unit === "per_kw"
          ? q.specUnit === "W" ? q.specValue / 1000 : q.specUnit === "kW" ? q.specValue : undefined
          : unit === "per_kwh" && q.specUnit === "kWh" ? q.specValue : undefined;
  const clean = (ls: MarketListing[]) => cleanListings(ls, { category, snapshot: snapshotItem, targetSize });
  const listings = rankAndMergeListings(
    [clean(fbRes.listings), clean(darazRes.listings), clean(olxRes.listings)],
    trimmed,
    city,
  );
  const live = listings.length > 0;

  const error = live
    ? undefined
    : sources
        .map((s) => s.error)
        .filter(Boolean)
        .join("; ") || "Live marketplaces lookup failed; using 2026 market snapshot.";

  const result: MarketLookupResult = {
    query: trimmed,
    category,
    live,
    listings,
    sources,
    snapshot: snapshotItem,
    fetchedAt,
    error,
  };

  if (live) {
    marketCache.set(cacheKey, { value: result, expiresAt: Date.now() + MARKET_CACHE_TTL_MS });
  }
  return result;
};
