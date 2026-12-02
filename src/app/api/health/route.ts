import { connection, NextResponse } from "next/server";

export async function GET() {
  await connection();
  return NextResponse.json({
    ok: true,
    service: "solar-ai",
    defaultProvider: process.env.AI_PROVIDER ?? "gemini",
    timestamp: new Date().toISOString(),
  });
}
