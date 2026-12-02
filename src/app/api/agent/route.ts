import type { NextRequest } from "next/server";
import { AgentRequest } from "@/contracts";
import { runAgent } from "@/agent/orchestrator";
import { getStore } from "@/db";
import { resolveProvider } from "@/llm";
import { checkRateLimit } from "@/sources/rateLimit";

const MAX_BODY_BYTES = 30 * 1024 * 1024; // ~18 images × 1.5 MB base64 + text

/**
 * POST /api/agent — start ({ input }) or resume ({ auditId, answers }) an audit.
 * Streams AgentEvents as NDJSON. BYOK via x-ai-provider / x-ai-key headers (never stored or logged).
 */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit(req, "agent", 12, 60_000);
  if (!rl.allowed) return Response.json({ error: "Too many audits — try again in a minute." }, { status: 429, headers: { "Retry-After": "60" } });

  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES) return Response.json({ error: "Request too large — downscale images before upload." }, { status: 413 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = AgentRequest.safeParse(body);
  if (!parsed.success) {
    // Report issues from the branch the client meant (start vs resume) instead of the opaque union error.
    const branch = body && typeof body === "object" && "input" in body ? AgentRequest.options[0] : AgentRequest.options[1];
    const issues = branch.safeParse(body).error?.issues ?? parsed.error.issues;
    return Response.json({ error: "Invalid request", issues: issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
  }

  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  const { provider, client, error } = resolveProvider(req.headers, process.env, abort.signal);
  if (error) return Response.json({ error }, { status: 400 });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const ev of runAgent(parsed.data, { store: getStore(), provider, llm: client, signal: abort.signal })) {
          // A disconnected client makes enqueue throw; breaking out returns the generator, whose finally persists.
          try {
            controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
          } catch {
            break;
          }
        }
      } catch (e) {
        try {
          controller.enqueue(encoder.encode(JSON.stringify({ type: "error", message: "The audit failed unexpectedly — please retry.", retryable: true }) + "\n"));
          controller.enqueue(encoder.encode(JSON.stringify({ type: "done", status: "failed" }) + "\n"));
        } catch {
          /* client gone */
        }
        console.error("agent route error", (e as Error).message);
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
