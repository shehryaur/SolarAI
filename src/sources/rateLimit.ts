import type { NextRequest } from "next/server";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Simple fixed-window in-memory rate limiter for public source proxy routes.
 * Prevents abuse of NASA POWER / OLX fetches without requiring external Redis.
 */
export function checkRateLimit(
  req: NextRequest,
  routeKey: string,
  limit = 30,
  windowMs = 60_000,
): { allowed: boolean; remaining: number; resetAt: number } {
  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",").at(-1)?.trim() || req.headers.get("x-real-ip") || "local";
  const key = `${routeKey}:${ip}`;
  const now = Date.now();

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    const fresh: Bucket = { count: 1, resetAt: now + windowMs };
    buckets.set(key, fresh);
    // Occasional cleanup if map grows large
    if (buckets.size > 1000) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    return { allowed: true, remaining: limit - 1, resetAt: fresh.resetAt };
  }

  existing.count += 1;
  return {
    allowed: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
  };
}
