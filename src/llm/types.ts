import type { AiProvider } from "@/contracts";

/** JSON Schema object for tool parameters (subset both providers accept). */
export type JsonSchema = Record<string, unknown>;

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export type UserPart = { type: "text"; text: string } | { type: "image"; mimeType: string; base64: string };

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  name: string;
  output: string;
  isError?: boolean;
}

export interface TurnResult {
  text: string;
  toolCalls: ToolCall[];
  stop: "tool_use" | "end" | "max_tokens" | "refusal" | "other";
}

/**
 * Provider-native history lives inside the session so provider-specific blocks
 * (Claude thinking blocks, Gemini thought signatures) are replayed unchanged.
 */
export interface ChatSession {
  send(parts: UserPart[]): Promise<TurnResult>;
  sendToolResults(results: ToolResult[]): Promise<TurnResult>;
}

export interface LlmClient {
  provider: AiProvider;
  model: string;
  startSession(opts: { system: string; tools: ToolSpec[] }): ChatSession;
  /** One-shot call that must answer with a single JSON object (vision extraction). */
  generateJson(opts: { system: string; parts: UserPart[]; maxTokens?: number }): Promise<string>;
}

/** Strip anything key-shaped and cap length before an SDK error reaches clients or storage. */
export function sanitizeError(msg: string): string {
  return msg.replace(/(sk-ant-[\w-]+|AIza[\w-]{20,}|key=[^&\s]+)/g, "[redacted]").slice(0, 300);
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(sanitizeError(message));
    this.name = "LlmError";
  }
}
