import type { NextRequest } from "next/server";
import { getStore } from "@/db";

/** GET /api/audit/[id] — the stored AuditRecord (report + trace + pending questions). */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/audit/[id]">) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return Response.json({ error: "Invalid audit id" }, { status: 400 });
  const rec = await getStore().getRecord(id);
  if (!rec) return Response.json({ error: "Audit not found" }, { status: 404 });
  return Response.json(rec, { headers: { "Cache-Control": "no-store" } });
}
