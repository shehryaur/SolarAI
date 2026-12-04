import type { NextRequest } from "next/server";
import { after, NextResponse } from "next/server";
import { GeoPoint } from "@/contracts";
import { checkRateLimit } from "@/sources/rateLimit";
import { findStores, type StoresResult } from "@/sources/stores";

const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { value: StoresResult; expiresAt: number }>();

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "stores", 20, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429, headers: { "Retry-After": "60" } });

  const sp = req.nextUrl.searchParams;
  const loc = GeoPoint.safeParse({ lat: Number(sp.get("lat")), lng: Number(sp.get("lng")) });
  if (!loc.success) return NextResponse.json({ error: "Invalid lat/lng" }, { status: 400 });
  const radiusRaw = Number(sp.get("radius") ?? 8000);
  const radiusM = Number.isFinite(radiusRaw) ? Math.min(20000, Math.max(500, radiusRaw)) : 8000;

  const { lat, lng } = loc.data;
  const key = `${lat.toFixed(2)},${lng.toFixed(2)},${Math.round(radiusM / 1000)}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return NextResponse.json({ ...hit.value, source: "OpenStreetMap", cached: true });

  const put = (value: StoresResult, ttl = TTL_MS) => {
    if (cache.size >= 300) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { value, expiresAt: Date.now() + ttl });
  };

  const { full, ...value } = await findStores({ lat, lng, radiusM, signal: req.signal });
  if (value.live) put(value, value.partial ? 2 * 60_000 : TTL_MS);
  // Quick list went out without phones: let Overpass finish and cache the full list for next time.
  if (full) after(async () => {
    const r = await full;
    if (r.live) put(r);
  });
  return NextResponse.json({ ...value, source: "OpenStreetMap" });
}
