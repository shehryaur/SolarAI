import type { GeoPoint, GetSolarResource, SolarResource } from "@/contracts";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4500;

interface CacheEntry {
  value: SolarResource;
  expiresAt: number;
}

const solarCache = new Map<string, CacheEntry>();

const NASA_MONTH_KEYS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
] as const;

/** Verified typical horizontal GHI (kWh/m²/day, Jan..Dec) for major Pakistani cities (NASA POWER climatology baseline). */
const PAKISTAN_FALLBACK_TABLE: Array<{
  city: string;
  lat: number;
  lng: number;
  ghi: number[];
}> = [
  {
    city: "Islamabad / Rawalpindi",
    lat: 33.6844,
    lng: 73.0479,
    ghi: [3.1, 3.8, 4.9, 5.9, 6.6, 6.9, 6.0, 5.5, 5.2, 4.5, 3.6, 2.9],
  },
  {
    city: "Lahore",
    lat: 31.5204,
    lng: 74.3587,
    ghi: [3.2, 4.0, 5.1, 6.0, 6.6, 6.6, 5.8, 5.4, 5.1, 4.4, 3.5, 3.0],
  },
  {
    city: "Karachi",
    lat: 24.8607,
    lng: 67.0011,
    ghi: [4.3, 5.0, 5.8, 6.3, 6.5, 6.1, 5.1, 4.9, 5.4, 5.2, 4.6, 4.1],
  },
  {
    city: "Multan",
    lat: 30.1575,
    lng: 71.5249,
    ghi: [3.5, 4.4, 5.4, 6.2, 6.8, 6.8, 6.2, 5.8, 5.5, 4.7, 3.8, 3.2],
  },
  {
    city: "Peshawar",
    lat: 34.0151,
    lng: 71.5249,
    ghi: [3.0, 3.7, 4.8, 5.8, 6.7, 7.1, 6.3, 5.8, 5.3, 4.4, 3.5, 2.9],
  },
  {
    city: "Quetta",
    lat: 30.1798,
    lng: 66.975,
    ghi: [3.8, 4.6, 5.7, 6.7, 7.5, 7.9, 7.5, 7.1, 6.5, 5.5, 4.4, 3.7],
  },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Simple monthly transposition factor from horizontal GHI to equator-facing tilted plane
 * based on site latitude and seasonal solar declination.
 */
function applyTiltFactor(ghiMonthly: number[], lat: number, tiltDeg: number): number[] {
  if (tiltDeg <= 1) return ghiMonthly.map(round2);
  const absLat = Math.abs(lat);
  const isNorth = lat >= 0;
  // Approximate solar declination per month (Jan..Dec) in degrees
  const decl = [-20.9, -13.0, -2.4, 9.4, 18.8, 23.1, 21.2, 13.5, 2.2, -9.6, -18.9, -23.0];

  return ghiMonthly.map((ghi, mIdx) => {
    const d = isNorth ? decl[mIdx] : -decl[mIdx];
    const noonAltHoriz = Math.max(15, 90 - Math.abs(absLat - d));
    const noonAltTilted = Math.max(15, Math.min(90, noonAltHoriz + (absLat - d > 0 ? tiltDeg : -tiltDeg * 0.6)));
    const ratio =
      Math.sin((noonAltTilted * Math.PI) / 180) / Math.sin((noonAltHoriz * Math.PI) / 180);
    // Blend 75% beam ratio + 25% isotropic diffuse so factor stays realistic [0.85..1.35]
    const factor = Math.min(1.35, Math.max(0.85, 0.75 * ratio + 0.25));
    return round2(ghi * factor);
  });
}

function finalizeResource(
  location: GeoPoint,
  ghiMonthly: number[],
  source: SolarResource["source"],
  provenance: SolarResource["provenance"],
  opts?: { tiltDeg?: number },
): SolarResource {
  const hasTilt = typeof opts?.tiltDeg === "number" && opts.tiltDeg > 0;
  const values = hasTilt
    ? applyTiltFactor(ghiMonthly, location.lat, opts.tiltDeg!)
    : ghiMonthly.map(round2);

  const avg = round2(values.reduce((s, v) => s + v, 0) / 12);

  return {
    location,
    monthlyPeakSunHours: values,
    plane: hasTilt ? "tilted" : "horizontal",
    tiltDeg: hasTilt ? opts?.tiltDeg : undefined,
    annualAvgPeakSunHours: avg,
    source,
    provenance,
    fetchedAt: new Date().toISOString(),
  };
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeout, external]);
  }
  return timeout;
}

async function fetchNasaPower(location: GeoPoint, signal?: AbortSignal): Promise<number[] | null> {
  const url =
    `https://power.larc.nasa.gov/api/temporal/climatology/point` +
    `?parameters=ALLSKY_SFC_SW_DWN&community=RE&longitude=${encodeURIComponent(location.lng.toFixed(4))}` +
    `&latitude=${encodeURIComponent(location.lat.toFixed(4))}&format=JSON`;

  const res = await fetch(url, {
    signal: combineSignals(DEFAULT_TIMEOUT_MS, signal),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;

  const json = (await res.json()) as {
    properties?: { parameter?: { ALLSKY_SFC_SW_DWN?: Record<string, number> } };
  };
  const param = json.properties?.parameter?.ALLSKY_SFC_SW_DWN;
  if (!param) return null;

  const values = NASA_MONTH_KEYS.map((k) => param[k]);
  if (values.some((v) => typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 12)) {
    return null;
  }
  return values;
}

async function fetchOpenMeteo(location: GeoPoint, signal?: AbortSignal): Promise<number[] | null> {
  const url =
    `https://archive-api.open-meteo.com/v1/archive` +
    `?latitude=${encodeURIComponent(location.lat.toFixed(4))}` +
    `&longitude=${encodeURIComponent(location.lng.toFixed(4))}` +
    `&start_date=2025-01-01&end_date=2025-12-31&daily=shortwave_radiation_sum&timezone=auto`;

  const res = await fetch(url, {
    signal: combineSignals(DEFAULT_TIMEOUT_MS, signal),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;

  const json = (await res.json()) as {
    daily?: { time?: string[]; shortwave_radiation_sum?: Array<number | null> };
  };
  const times = json.daily?.time;
  const rads = json.daily?.shortwave_radiation_sum;
  if (!Array.isArray(times) || !Array.isArray(rads) || times.length !== rads.length) {
    return null;
  }

  const sums = new Array<number>(12).fill(0);
  const counts = new Array<number>(12).fill(0);
  for (let i = 0; i < times.length; i++) {
    const val = rads[i];
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) continue;
    const month = Number(times[i].slice(5, 7)) - 1;
    if (month >= 0 && month < 12) {
      sums[month] += val / 3.6; // MJ/m²/day → kWh/m²/day
      counts[month]++;
    }
  }
  if (counts.some((c) => c === 0)) return null;
  return sums.map((s, idx) => s / counts[idx]);
}

function nearestFallbackGhi(location: GeoPoint): number[] {
  let best = PAKISTAN_FALLBACK_TABLE[0];
  let bestDistSq = Infinity;
  for (const entry of PAKISTAN_FALLBACK_TABLE) {
    const dLat = location.lat - entry.lat;
    const dLng = location.lng - entry.lng;
    const distSq = dLat * dLat + dLng * dLng;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = entry;
    }
  }
  return best.ghi;
}

const MAX_CACHE_ENTRIES = 500;

/**
 * Fetches monthly solar resource (kWh/m²/day) from NASA POWER with Open-Meteo and
 * Pakistani climatology table fallbacks. Never throws.
 */
export const getSolarResource: GetSolarResource = async (location, opts) => {
  const roundedTilt = typeof opts?.tiltDeg === "number" ? Math.round(opts.tiltDeg) : "h";
  const cacheKey = `${location.lat.toFixed(2)},${location.lng.toFixed(2)},${roundedTilt}`;
  const cached = solarCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.value, location };
  }
  if (solarCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = solarCache.keys().next().value;
    if (oldestKey !== undefined) solarCache.delete(oldestKey);
  }

  try {
    const nasa = await fetchNasaPower(location, opts?.signal);
    if (nasa) {
      const resource = finalizeResource(location, nasa, "nasa_power", "api", opts);
      solarCache.set(cacheKey, { value: resource, expiresAt: Date.now() + CACHE_TTL_MS });
      return resource;
    }
  } catch {
    // Fall through to Open-Meteo
  }

  try {
    const meteo = await fetchOpenMeteo(location, opts?.signal);
    if (meteo) {
      const resource = finalizeResource(location, meteo, "open_meteo", "api", opts);
      solarCache.set(cacheKey, { value: resource, expiresAt: Date.now() + CACHE_TTL_MS });
      return resource;
    }
  } catch {
    // Fall through to offline Pakistani climate table
  }

  const fallbackGhi = nearestFallbackGhi(location);
  return finalizeResource(location, fallbackGhi, "fallback_table", "table", opts);
};
