import type { NextRequest } from "next/server";
import { z } from "zod";
import { ImageInput, SystemDesign } from "@/contracts";
import { readQuote } from "@/agent/vision";
import { auditQuote, parseQuoteTextBasic } from "@/engine/quote";
import { LlmError, resolveProvider } from "@/llm";
import { getPriceSnapshot } from "@/sources/market";
import { checkRateLimit } from "@/sources/rateLimit";

const QuoteRequest = z
  .object({
    images: z.array(ImageInput).max(3).default([]),
    text: z.string().max(8000).optional(),
    source: z.enum(["installer_quote", "olx_listing", "fb_marketplace_paste", "manual"]).default("installer_quote"),
    design: SystemDesign.optional(),
  })
  .refine((r) => r.images.length > 0 || (r.text && r.text.trim().length > 0), { message: "send images or text" });

/**
 * POST /api/quote — standalone quote / used-listing auditor.
 * Reads photo or pasted text (LLM if a key is available, else heuristic text parser), then runs auditQuote.
 */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit(req, "quote", 20, 60_000);
  if (!rl.allowed) return Response.json({ error: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "60" } });

  if (Number(req.headers.get("content-length") ?? 0) > 8 * 1024 * 1024) {
    return Response.json({ error: "Request too large — downscale images before upload." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = QuoteRequest.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid request", issues: parsed.error.issues.slice(0, 10) }, { status: 400 });
  const { images, text, source, design } = parsed.data;

  const { client, error } = resolveProvider(req.headers, process.env, req.signal);
  if (error) return Response.json({ error }, { status: 400 });
  let quote;
  let reader: "llm" | "heuristic" = "heuristic";
  try {
    if (client) {
      quote = await readQuote(client, images, text);
      quote = { ...quote, source };
      reader = "llm";
    } else if (text) {
      quote = parseQuoteTextBasic(text, source);
    } else {
      return Response.json({ error: "No AI key configured — paste the quote text instead of a photo." }, { status: 400 });
    }
  } catch (e) {
    if (text) quote = parseQuoteTextBasic(text, source);
    else return Response.json({ error: e instanceof LlmError ? e.message : "Could not read the quote" }, { status: 502 });
  }

  const audit = auditQuote(quote, { snapshot: getPriceSnapshot(), design });
  return Response.json({ quote, audit, reader }, { headers: { "Cache-Control": "no-store" } });
}
