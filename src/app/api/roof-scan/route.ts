import type { NextRequest } from "next/server";
import { z } from "zod";
import { ImageInput } from "@/contracts";
import { scanRoofFrames } from "@/agent/vision";
import { LlmError, resolveProvider } from "@/llm";
import { recommendedPanelTiltDeg } from "@/sensors/sunAlign";
import { checkRateLimit } from "@/sources/rateLimit";

const Frame = ImageInput.pick({ mimeType: true, base64: true }).extend({
  headingDeg: z.number().min(0).max(360).optional(),
});
const RoofScanRequest = z.object({
  frames: z.array(Frame).min(1).max(6),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

/**
 * POST /api/roof-scan — frames from a roof video (with compass headings) → obstacles with
 * bounding boxes, overall shade, and the recommended panel facing / tilt.
 * BYOK key travels in headers only; never logged or stored.
 */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit(req, "roof-scan", 10, 60_000);
  if (!rl.allowed) return Response.json({ error: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "60" } });
  if (Number(req.headers.get("content-length") ?? 0) > 14 * 1024 * 1024) {
    return Response.json({ error: "Too much video data — record a shorter clip." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = RoofScanRequest.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid request", issues: parsed.error.issues.slice(0, 10) }, { status: 400 });
  const { frames, lat } = parsed.data;

  const { client, error } = resolveProvider(req.headers, process.env, req.signal);
  if (error) return Response.json({ error }, { status: 400 });
  if (!client) return Response.json({ error: "No AI key configured — add one in settings to scan the roof." }, { status: 400 });

  try {
    const scan = await scanRoofFrames(
      client,
      frames.map((f) => ({ image: { mimeType: f.mimeType, base64: f.base64 }, headingDeg: f.headingDeg })),
    );
    return Response.json(
      { ...scan, recommended: { azimuthDeg: 180, tiltDeg: lat !== undefined ? recommendedPanelTiltDeg(lat) : 25 } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json({ error: e instanceof LlmError ? e.message : "Could not read the roof video" }, { status: 502 });
  }
}
