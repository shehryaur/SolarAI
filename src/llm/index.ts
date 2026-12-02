import { AiProvider, BYOK_HEADERS } from "@/contracts";
import { createAnthropicClient } from "./anthropic";
import { createGeminiClient } from "./gemini";
import type { LlmClient } from "./types";

export * from "./types";
export { parseJsonObject } from "./json";

export interface ResolvedProvider {
  provider: AiProvider;
  client: LlmClient | null; // null → no key available: agent runs the offline planner
  keySource: "byok" | "env" | "none";
  /** Set when the request is invalid (e.g. malformed BYOK key) — routes answer 400. */
  error?: string;
}

/**
 * Provider choice: x-ai-provider header → AI_PROVIDER env → "gemini".
 * Key: x-ai-key header (BYOK, never stored/logged) → provider env key.
 */
export function resolveProvider(headers: Headers, env: NodeJS.ProcessEnv = process.env, signal?: AbortSignal): ResolvedProvider {
  const hdr = AiProvider.safeParse(headers.get(BYOK_HEADERS.provider)?.trim().toLowerCase());
  const envProv = AiProvider.safeParse(env.AI_PROVIDER?.trim().toLowerCase());
  const serverProvider: AiProvider = envProv.success ? envProv.data : "gemini";
  const provider: AiProvider = hdr.success ? hdr.data : serverProvider;

  const byok = headers.get(BYOK_HEADERS.key)?.trim();
  if (byok && (byok.length < 20 || byok.length > 300 || /\s/.test(byok))) {
    return { provider, client: null, keySource: "none", error: "The API key you entered doesn't look valid." };
  }
  // The server's own key is only spent on the server's configured provider — a header can't
  // switch a deployment onto a different paid key.
  const envKey =
    provider !== serverProvider ? undefined : provider === "anthropic" ? env.ANTHROPIC_API_KEY : (env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY);
  const key = byok || envKey;
  if (!key) return { provider, client: null, keySource: "none" };

  const client =
    provider === "anthropic"
      ? createAnthropicClient({
          apiKey: key,
          model: env.ANTHROPIC_MODEL || undefined,
          effort: (env.ANTHROPIC_EFFORT as "low" | "medium" | "high" | undefined) || undefined,
          signal,
        })
      : createGeminiClient({ apiKey: key, model: env.GEMINI_MODEL || undefined, signal });
  return { provider, client, keySource: byok && key === byok ? "byok" : "env" };
}
