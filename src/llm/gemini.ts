import { GoogleGenAI, ThinkingLevel, type Content, type GenerateContentResponse, type Part } from "@google/genai";
import { LlmError, type ChatSession, type LlmClient, type ToolSpec, type TurnResult, type UserPart } from "./types";

export function createGeminiClient(opts: { apiKey: string; model?: string; signal?: AbortSignal }): LlmClient {
  const ai = new GoogleGenAI({ apiKey: opts.apiKey });
  const model = opts.model ?? "gemini-3.8-flash";

  const toParts = (parts: UserPart[]): Part[] =>
    parts.map((p) => (p.type === "text" ? { text: p.text } : { inlineData: { mimeType: p.mimeType, data: p.base64 } }));

  async function call(params: { system: string; contents: Content[]; tools?: ToolSpec[]; json?: boolean }): Promise<GenerateContentResponse> {
    try {
      return await ai.models.generateContent({
        model,
        contents: params.contents,
        config: {
          systemInstruction: params.system,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          abortSignal: opts.signal ? AbortSignal.any([AbortSignal.timeout(90_000), opts.signal]) : AbortSignal.timeout(90_000),
          ...(params.tools?.length
            ? { tools: [{ functionDeclarations: params.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] }
            : {}),
          ...(params.json ? { responseMimeType: "application/json" } : {}),
        },
      });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      const status = (e as { status?: number }).status;
      if (status === 400 && /api key/i.test(msg)) throw new LlmError("Gemini API key rejected", false);
      if (status === 401 || status === 403) throw new LlmError("Gemini API key rejected", false);
      if (status === 400) throw new LlmError(`Gemini rejected the request: ${msg}`, false);
      throw new LlmError(`Gemini request failed: ${msg}`, true);
    }
  }

  let counter = 0;
  function toTurn(res: GenerateContentResponse): { turn: TurnResult; content?: Content } {
    const cand = res.candidates?.[0];
    const content = cand?.content;
    const calls = (res.functionCalls ?? []).map((fc) => ({
      id: fc.id ?? `gem-${++counter}`,
      name: fc.name ?? "",
      args: (fc.args ?? {}) as Record<string, unknown>,
    }));
    const text = (content?.parts ?? [])
      .filter((p) => typeof p.text === "string" && !p.thought)
      .map((p) => p.text)
      .join("\n");
    const reason = String(cand?.finishReason ?? "");
    const stop: TurnResult["stop"] = calls.length
      ? "tool_use"
      : reason === "MAX_TOKENS"
        ? "max_tokens"
        : reason === "SAFETY" || reason === "PROHIBITED_CONTENT"
          ? "refusal"
          : "end";
    return { turn: { text, toolCalls: calls, stop }, content };
  }

  return {
    provider: "gemini",
    model,
    startSession({ system, tools }): ChatSession {
      const contents: Content[] = [];
      let lastCalls: { id: string; name: string }[] = [];
      const turn = async (): Promise<TurnResult> => {
        const res = await call({ system, contents, tools });
        const { turn, content } = toTurn(res);
        // Replay the model turn unchanged (keeps thought signatures valid).
        if (content) contents.push({ role: "model", parts: content.parts ?? [] });
        lastCalls = turn.toolCalls.map((c) => ({ id: c.id, name: c.name }));
        return turn;
      };
      return {
        async send(parts) {
          contents.push({ role: "user", parts: toParts(parts) });
          return turn();
        },
        async sendToolResults(results) {
          contents.push({
            role: "user",
            parts: results.map((r) => {
              const origId = lastCalls.find((c) => c.id === r.id)?.id;
              return {
                functionResponse: {
                  ...(origId && !origId.startsWith("gem-") ? { id: origId } : {}),
                  name: r.name,
                  response: r.isError ? { error: r.output } : { output: r.output },
                },
              };
            }),
          });
          return turn();
        },
      };
    },
    async generateJson({ system, parts }) {
      const res = await call({ system, contents: [{ role: "user", parts: toParts(parts) }], json: true });
      const { turn } = toTurn(res);
      if (turn.stop === "refusal") throw new LlmError("The model declined to read this image", false);
      return turn.text;
    },
  };
}
