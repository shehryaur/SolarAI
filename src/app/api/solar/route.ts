import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { GeoPoint } from "@/contracts";
import { getSolarResource } from "@/sources/solar";
import { checkRateLimit } from "@/sources/rateLimit";

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "solar", 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Try again shortly." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  const sp = req.nextUrl.searchParams;
  const latRaw = sp.get("lat");
  const lngRaw = sp.get("lng");
  const tiltRaw = sp.get("tilt");
  const azimuthRaw = sp.get("azimuth");

  const parsedLoc = GeoPoint.safeParse({
    lat: latRaw !== null ? Number(latRaw) : NaN,
    lng: lngRaw !== null ? Number(lngRaw) : NaN,
  });

  if (!parsedLoc.success) {
    return NextResponse.json(
      { error: "Invalid lat/lng coordinates", details: parsedLoc.error.flatten() },
      { status: 400 },
    );
  }

  const tiltDeg = tiltRaw !== null && Number.isFinite(Number(tiltRaw)) ? Number(tiltRaw) : undefined;
  const azimuthDeg =
    azimuthRaw !== null && Number.isFinite(Number(azimuthRaw)) ? Number(azimuthRaw) : undefined;

  const resource = await getSolarResource(parsedLoc.data, {
    tiltDeg,
    azimuthDeg,
    signal: req.signal,
  });

  return NextResponse.json(resource, {
    headers: { "Cache-Control": "private, max-age=3600" },
  });
}
