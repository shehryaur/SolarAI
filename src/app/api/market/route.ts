import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { PriceCategory } from "@/contracts";
import { getPriceSnapshot, lookupMarket } from "@/sources/market";
import { checkRateLimit } from "@/sources/rateLimit";

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "market", 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Try again shortly." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  const sp = req.nextUrl.searchParams;
  if (sp.get("snapshot") === "1") {
    return NextResponse.json(getPriceSnapshot(), {
      headers: { "Cache-Control": "public, max-age=300" },
    });
  }

  const query = (sp.get("q") ?? "solar panel 585w").slice(0, 120);
  const city = (sp.get("city") ?? "").slice(0, 60).trim() || undefined;
  const categoryRaw = sp.get("category");
  const parsedCategory = categoryRaw ? PriceCategory.safeParse(categoryRaw) : null;

  if (categoryRaw && !parsedCategory?.success) {
    return NextResponse.json({ error: "Invalid price category" }, { status: 400 });
  }

  const result = await lookupMarket(query, {
    category: parsedCategory?.success ? parsedCategory.data : undefined,
    city,
    timeoutMs: 5000,
    signal: req.signal,
  });

  return NextResponse.json(result);
}
