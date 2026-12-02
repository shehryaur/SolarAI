/**
 * LIVE bill-reading eval (costs API calls). Skipped unless EVAL_LIVE=1.
 * Put redacted bill photos in evals/bills/images/<name>.jpg with <name>.expected.json:
 *   { "disco": "IESCO", "phase": "single", "sanctionedLoadKw": 4, "currentUnits": 340, "tariffCategory": "residential_unprotected" }
 * Run: npm run eval:bills   (uses AI_PROVIDER + GEMINI_API_KEY / ANTHROPIC_API_KEY from env)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { readBillImages } from "@/agent/vision";
import { resolveProvider } from "@/llm";

const DIR = path.resolve(import.meta.dirname, "../../evals/bills/images");
const live = process.env.EVAL_LIVE === "1";
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)) : [];

describe.skipIf(!live || files.length === 0)("live bill eval", () => {
  const { client, provider } = resolveProvider(new Headers());
  const scores: Record<string, number> = {};
  for (const f of files) {
    it(`${f} (${provider})`, { timeout: 120_000 }, async () => {
      if (!client) throw new Error("no API key in env");
      const expPath = path.join(DIR, f.replace(/\.[^.]+$/, ".expected.json"));
      const expected = JSON.parse(fs.readFileSync(expPath, "utf8")) as Record<string, unknown>;
      const ext = f.split(".").pop()!.toLowerCase();
      const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      const x = await readBillImages(client, [{ mimeType: mime, base64: fs.readFileSync(path.join(DIR, f)).toString("base64") }]);
      const got = x.bill as Record<string, unknown>;
      const keys = Object.keys(expected);
      const hits = keys.filter((k) => got[k] === expected[k]);
      scores[f] = hits.length / keys.length;
      console.log(f, `${hits.length}/${keys.length}`, keys.filter((k) => !hits.includes(k)).map((k) => `${k}: got ${got[k]} want ${expected[k]}`));
      expect(scores[f]).toBeGreaterThanOrEqual(0.6);
    });
  }
});
