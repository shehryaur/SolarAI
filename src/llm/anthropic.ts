import Anthropic from "@anthropic-ai/sdk";
import { LlmError, type ChatSession, type LlmClient, type ToolSpec, type TurnResult, type UserPart } from "./types";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export function createAnthropicClient(opts: { apiKey: string; model?: string; effort?: Effort; signal?: AbortSignal }): LlmClient {
  const client = new Anthropic({ apiKey: opts.apiKey, timeout: 90_000, maxRetries: 1 });
  const model = opts.model ?? "claude-opus-5-5";
  const effort: Effort = opts.effort ?? "low";

  const toParts = (parts: UserPart[]): Anthropic.Beta.BetaContentBlockParam[] =>
    parts.map((p) =>
      p.type === "text"
        ? { type: "text", text: p.text }
        : {
            type: "image",
            source: { type: "base64", media_type: p.mimeType as "image/jpeg" | "image/png" | "image/webp", data: p.base64 },
          },
    );

  async function call(params: {
    system: string;
    messages: Anthropic.Beta.BetaMessageParam[];
    tools?: ToolSpec[];
    maxTokens: number;
  }): Promise<Anthropic.Beta.BetaMessage> {
    try {
      return await client.beta.messages.create({
        model,
        max_tokens: params.maxTokens,
        system: params.system,
        messages: params.messages,
        tools: params.tools?.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema,
        })),
        output_config: { effort },
        // Server-side fallback when a safety classifier declines (default routing by category).
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      }, { signal: opts.signal });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
        throw new LlmError("Anthropic API key rejected", false);
      if (e instanceof Anthropic.BadRequestError) throw new LlmError(`Anthropic rejected the request: ${e.message}`, false);
      if (e instanceof Anthropic.RateLimitError) throw new LlmError("Anthropic rate limit — try again shortly", true);
      if (e instanceof Anthropic.APIError) throw new LlmError(`Anthropic API error ${e.status ?? ""}`, true);
      throw new LlmError(`Anthropic request failed: ${(e as Error).message}`, true);
    }
  }

  function toTurn(msg: Anthropic.Beta.BetaMessage): TurnResult {
    const text = msg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const toolCalls = msg.content
      .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
      .map((b) => ({ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> }));
    const stop =
      msg.stop_reason === "tool_use"
        ? "tool_use"
        : msg.stop_reason === "end_turn"
          ? "end"
          : msg.stop_reason === "max_tokens"
            ? "max_tokens"
            : msg.stop_reason === "refusal"
              ? "refusal"
              : "other";
    return { text, toolCalls, stop };
  }

  return {
    provider: "anthropic",
    model,
    startSession({ system, tools }): ChatSession {
      const messages: Anthropic.Beta.BetaMessageParam[] = [];
      const turn = async (): Promise<TurnResult> => {
        let msg = await call({ system, messages, tools, maxTokens: 16000 });
        // pause_turn: re-send so the server continues the same turn.
        for (let i = 0; msg.stop_reason === "pause_turn" && i < 3; i++) {
          messages.push({ role: "assistant", content: msg.content });
          msg = await call({ system, messages, tools, maxTokens: 16000 });
        }
        // Append the full content (thinking blocks included) unchanged.
        messages.push({ role: "assistant", content: msg.content });
        return toTurn(msg);
      };
      return {
        async send(parts) {
          messages.push({ role: "user", content: toParts(parts) });
          return turn();
        },
        async sendToolResults(results) {
          messages.push({
            role: "user",
            content: results.map((r) => ({
              type: "tool_result" as const,
              tool_use_id: r.id,
              content: r.output,
              is_error: r.isError ?? false,
            })),
          });
          return turn();
        },
      };
    },
    async generateJson({ system, parts, maxTokens }) {
      const msg = await call({ system, messages: [{ role: "user", content: toParts(parts) }], maxTokens: maxTokens ?? 8000 });
      const t = toTurn(msg);
      if (t.stop === "refusal") throw new LlmError("The model declined to read this image", false);
      return t.text;
    },
  };
}
