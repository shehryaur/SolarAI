/**
 * Electrical & solar shops near a point — real, community-mapped OpenStreetMap data, two ways:
 *  - Overpass: full tags (phone, opening hours, website) but public servers are often queued.
 *  - Photon (komoot): fast name search, no phone numbers.
 * findStores asks both; Overpass wins if it answers within FAST_MS, otherwise Photon's list is
 * returned (`partial: true`) and the Overpass promise is handed back so the caller can cache it.
 * Phone/address coverage in Pakistan is sparse, so those fields are optional. Never throws.
 */

export interface Store {
  id: string;
  name: string;
  kind: "solar" | "electrical";
  phone?: string;
  address?: string;
  lat: number;
  lng: number;
  openingHours?: string;
  website?: string;
}

export interface StoresResult {
  stores: Store[];
  live: boolean;
  /** Fast list without phone numbers; the full list is still loading. */
  partial?: boolean;
  via?: "overpass" | "photon";
  error?: string;
}

// Public mirrors are often queued or down; all are queried at once and the first valid answer wins.
const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://z.overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const TIMEOUT_MS = 45_000;
const NAME_RE = "[Ss]olar|[Ee]lectric|ELECTRIC|SOLAR|UPS|[Ii]nverter|INVERTER|[Bb]attery|BATTERY";
const NAME_TEST = /solar|electric|ups\b|inverter|batter/i;
const SOLAR_TEST = /solar|inverter|panel|energy|batter/i;
const MAX_STORES = 80;

export function overpassQuery(lat: number, lng: number, radiusM: number): string {
  const a = `(around:${Math.round(radiusM)},${lat.toFixed(5)},${lng.toFixed(5)})`;
  return `[out:json][timeout:15];
(
  nwr["shop"~"^(electrical|energy|solar)$"]${a};
  nwr["craft"="electrician"]${a};
  nwr["shop"]["name"~"${NAME_RE}"]${a};
  nwr["craft"]["name"~"${NAME_RE}"]${a};
);
out center tags 200;`;
}

interface OsmEl {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

function clean(v: string | undefined, max = 160): string | undefined {
  const s = v?.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : undefined;
}

function address(t: Record<string, string>): string | undefined {
  if (t["addr:full"]) return clean(t["addr:full"]);
  const line = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  const parts = [line, t["addr:suburb"] ?? t["addr:neighbourhood"], t["addr:city"]].map((p) => clean(p)).filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

function safeUrl(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const u = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const p = new URL(u);
    return p.protocol === "https:" || p.protocol === "http:" ? p.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Pure: Overpass JSON → deduped, named shops (nearest-first is the caller's job). */
export function parseOverpass(json: unknown): Store[] {
  const els = (json as { elements?: OsmEl[] })?.elements;
  if (!Array.isArray(els)) return [];
  const out: Store[] = [];
  const seen = new Set<string>();
  for (const el of els) {
    const t = el.tags ?? {};
    const name = clean(t.name ?? t["name:en"], 100);
    if (!name) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    const typed = t.shop === "electrical" || t.shop === "energy" || t.shop === "solar" || t.craft === "electrician";
    if (!typed && !NAME_TEST.test(name)) continue;
    const key = `${name.toLowerCase()}@${lat.toFixed(3)},${lng.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `${el.type}/${el.id}`,
      name,
      kind: t.shop === "solar" || t.shop === "energy" || SOLAR_TEST.test(name) ? "solar" : "electrical",
      phone: clean(t.phone ?? t["contact:phone"] ?? t["contact:mobile"] ?? t.mobile, 40),
      address: address(t),
      lat,
      lng,
      openingHours: clean(t.opening_hours, 80),
      website: safeUrl(t.website ?? t["contact:website"]),
    });
    if (out.length >= MAX_STORES) break;
  }
  return out;
}

const dist2 = (a: { lat: number; lng: number }, lat: number, lng: number) => (a.lat - lat) ** 2 + ((a.lng - lng) * Math.cos((lat * Math.PI) / 180)) ** 2;

export async function findStoresOverpass(opts: { lat: number; lng: number; radiusM?: number; signal?: AbortSignal }): Promise<StoresResult> {
  const radius = Math.min(20000, Math.max(500, opts.radiusM ?? 8000));
  const body = new URLSearchParams({ data: overpassQuery(opts.lat, opts.lng, radius) }).toString();
  const race = new AbortController();
  const signals = [race.signal, AbortSignal.timeout(TIMEOUT_MS), ...(opts.signal ? [opts.signal] : [])];
  const signal = typeof AbortSignal.any === "function" ? AbortSignal.any(signals) : AbortSignal.timeout(TIMEOUT_MS);
  const errors: string[] = [];

  const attempt = async (url: string): Promise<Store[]> => {
    const host = new URL(url).host;
    try {
      const res = await fetch(url, {
        method: "POST",
        body,
        signal,
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": "SolarAI-StoreMap/1.0" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json().catch(() => null)) as { elements?: unknown } | null;
      // Broken mirrors answer 200 with an HTML error page — only a real elements array counts.
      if (!json || !Array.isArray(json.elements)) throw new Error("bad response");
      return parseOverpass(json).sort((a, b) => dist2(a, opts.lat, opts.lng) - dist2(b, opts.lat, opts.lng));
    } catch (e) {
      errors.push(`${host} ${(e as Error).name === "TimeoutError" || (e as Error).name === "AbortError" ? "timeout" : (e as Error).message}`);
      throw e;
    }
  };

  try {
    const stores = await Promise.any(ENDPOINTS.map(attempt));
    return { stores, live: true, via: "overpass" };
  } catch {
    return { stores: [], live: false, error: errors.join("; ") || "Store lookup failed" };
  } finally {
    race.abort();
  }
}

// ───────────────────────── Photon (fast, no phones) ─────────────────────────

const PHOTON = "https://photon.komoot.io/api/";
const PHOTON_TERMS = ["solar", "electric", "electrician", "inverter", "battery"];
const OSM_TYPE: Record<string, string> = { N: "node", W: "way", R: "relation" };

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | number | undefined>;
}

/** Pure: Photon GeoJSON → named electrical / solar shops. */
export function parsePhoton(json: unknown): Store[] {
  const feats = (json as { features?: PhotonFeature[] })?.features;
  if (!Array.isArray(feats)) return [];
  const out: Store[] = [];
  for (const f of feats) {
    const p = f.properties ?? {};
    const name = clean(typeof p.name === "string" ? p.name : undefined, 100);
    const c = f.geometry?.coordinates;
    if (!name || !c || typeof c[0] !== "number" || typeof c[1] !== "number") continue;
    const typed = p.osm_value === "electrical" || p.osm_value === "energy" || p.osm_value === "solar" || p.osm_value === "electrician";
    if (!typed && !NAME_TEST.test(name)) continue;
    const line = [p.housenumber, p.street].filter(Boolean).join(" ");
    const addr = [line, p.district ?? p.locality, p.city].map((x) => clean(typeof x === "string" ? x : undefined)).filter(Boolean);
    out.push({
      id: `${OSM_TYPE[String(p.osm_type)] ?? "osm"}/${p.osm_id ?? `${c[1]},${c[0]}`}`,
      name,
      kind: p.osm_value === "solar" || p.osm_value === "energy" || SOLAR_TEST.test(name) ? "solar" : "electrical",
      address: addr.length ? addr.join(", ") : undefined,
      lat: c[1],
      lng: c[0],
    });
  }
  return out;
}

export async function findStoresPhoton(opts: { lat: number; lng: number; radiusM?: number; signal?: AbortSignal }): Promise<StoresResult> {
  const r = Math.min(20000, Math.max(500, opts.radiusM ?? 8000));
  const dLat = r / 111_000;
  const dLng = r / (111_000 * Math.cos((opts.lat * Math.PI) / 180));
  const bbox = [opts.lng - dLng, opts.lat - dLat, opts.lng + dLng, opts.lat + dLat].map((v) => v.toFixed(4)).join(",");
  const timeout = AbortSignal.timeout(8000);
  const signal = opts.signal && typeof AbortSignal.any === "function" ? AbortSignal.any([timeout, opts.signal]) : timeout;
  const results = await Promise.allSettled(
    PHOTON_TERMS.map(async (q) => {
      const url = `${PHOTON}?q=${encodeURIComponent(q)}&bbox=${bbox}&limit=50&osm_tag=shop&osm_tag=craft`;
      const res = await fetch(url, { signal, headers: { Accept: "application/json", "User-Agent": "SolarAI-StoreMap/1.0" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parsePhoton(await res.json());
    }),
  );
  const seen = new Set<string>();
  const stores: Store[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const st of r.value) {
      const key = `${st.name.toLowerCase()}@${st.lat.toFixed(3)},${st.lng.toFixed(3)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stores.push(st);
    }
  }
  if (!results.some((r) => r.status === "fulfilled")) return { stores: [], live: false, via: "photon", error: "photon unavailable" };
  stores.sort((a, b) => dist2(a, opts.lat, opts.lng) - dist2(b, opts.lat, opts.lng));
  return { stores: stores.slice(0, MAX_STORES), live: true, via: "photon" };
}

/** Wait this long for Overpass (phones) before answering with Photon's quicker list. */
const FAST_MS = 4_000;

export async function findStores(opts: { lat: number; lng: number; radiusM?: number; signal?: AbortSignal }): Promise<StoresResult & { full?: Promise<StoresResult> }> {
  // Overpass keeps running past the request so the caller can cache the full answer.
  const full = findStoresOverpass({ ...opts, signal: undefined });
  const photon = findStoresPhoton(opts);
  const quick = await Promise.race([full.then((r) => (r.live ? r : null)), new Promise<null>((res) => setTimeout(() => res(null), FAST_MS))]);
  if (quick) return quick;
  const p = await photon;
  const settled = await Promise.race([full, Promise.resolve(null)]);
  if (settled?.live) return settled;
  if (p.live) return { ...p, partial: true, full };
  const f = await full;
  return f.live ? f : { stores: [], live: false, error: [f.error, p.error].filter(Boolean).join("; ") };
}
