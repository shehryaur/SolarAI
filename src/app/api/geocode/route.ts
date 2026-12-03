import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { GeoPoint } from "@/contracts";
import { checkRateLimit } from "@/sources/rateLimit";

interface GeocodePayload {
  city: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
  displayName: string | null;
  live: boolean;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const geocodeCache = new Map<string, { value: GeocodePayload; expiresAt: number }>();

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([timeout, external]);
  return timeout;
}

async function reverseViaBigDataCloud(lat: number, lng: number, signal: AbortSignal): Promise<GeocodePayload | null> {
  const url =
    `https://api.bigdatacloud.net/data/reverse-geocode-client` +
    `?latitude=${encodeURIComponent(lat.toFixed(4))}&longitude=${encodeURIComponent(lng.toFixed(4))}&localityLanguage=en`;
  const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    city?: string;
    locality?: string;
    principalSubdivision?: string;
    countryName?: string;
    countryCode?: string;
  };
  const city = (data.city || data.locality || data.principalSubdivision || "").trim() || null;
  const region = (data.principalSubdivision || "").trim() || null;
  const country = (data.countryName || "").trim() || null;
  const countryCode = (data.countryCode || "").trim() || null;
  const displayName = [city, region && region !== city ? region : null, country].filter(Boolean).join(", ") || null;
  if (!city && !country) return null;
  return { city, region, country, countryCode, displayName, live: true };
}

async function reverseViaNominatim(lat: number, lng: number, signal: AbortSignal): Promise<GeocodePayload | null> {
  const url =
    `https://nominatim.openstreetmap.org/reverse` +
    `?lat=${encodeURIComponent(lat.toFixed(4))}&lon=${encodeURIComponent(lng.toFixed(4))}&format=jsonv2&accept-language=en`;
  const res = await fetch(url, {
    signal,
    headers: {
      Accept: "application/json",
      "User-Agent": "SolarAI-App/1.0",
    },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    address?: {
      city?: string;
      town?: string;
      village?: string;
      county?: string;
      state?: string;
      country?: string;
      country_code?: string;
    };
  };
  const addr = data.address;
  if (!addr) return null;
  const city = (addr.city || addr.town || addr.village || addr.county || addr.state || "").trim() || null;
  const region = (addr.state || "").trim() || null;
  const country = (addr.country || "").trim() || null;
  const countryCode = addr.country_code ? addr.country_code.toUpperCase() : null;
  const displayName = [city, region && region !== city ? region : null, country].filter(Boolean).join(", ") || null;
  if (!city && !country) return null;
  return { city, region, country, countryCode, displayName, live: true };
}

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "geocode", 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429, headers: { "Retry-After": "60" } });
  }

  const sp = req.nextUrl.searchParams;
  const parsedLoc = GeoPoint.safeParse({
    lat: sp.get("lat") !== null ? Number(sp.get("lat")) : NaN,
    lng: sp.get("lng") !== null ? Number(sp.get("lng")) : NaN,
  });

  if (!parsedLoc.success) {
    return NextResponse.json({ error: "Invalid lat/lng coordinates" }, { status: 400 });
  }

  const { lat, lng } = parsedLoc.data;
  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.value, { headers: { "Cache-Control": "private, max-age=3600" } });
  }

  const signal = combineSignals(4500, req.signal);
  let payload: GeocodePayload | null = null;
  try {
    payload = await reverseViaBigDataCloud(lat, lng, signal);
  } catch {
    // Fallback to Nominatim
  }
  if (!payload) {
    try {
      payload = await reverseViaNominatim(lat, lng, signal);
    } catch {
      // Both failed
    }
  }

  if (!payload) {
    return NextResponse.json({
      city: null,
      region: null,
      country: null,
      countryCode: null,
      displayName: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      live: false,
    } satisfies GeocodePayload);
  }

  if (geocodeCache.size >= 500) {
    const oldest = geocodeCache.keys().next().value;
    if (oldest !== undefined) geocodeCache.delete(oldest);
  }
  geocodeCache.set(cacheKey, { value: payload, expiresAt: Date.now() + CACHE_TTL_MS });

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "private, max-age=3600" },
  });
}
