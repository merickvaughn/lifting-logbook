import type { Attributes } from '@opentelemetry/api';

/**
 * The port every LLM feature calls a model through (#1669). One adapter per provider owns the
 * request, the SDK's retries, the deadline and the span, so a feature builds its prompt and reads
 * the answer without importing a provider SDK. Nothing here may log a prompt, a payload or a
 * response: the caller names the span and its attributes, and adds counts only.
 */

/** One structured call: the import and supplement suggestions (#1174, #1381). */
export interface LlmStructuredCall {
  /** Instructions, including the response format. Holds none of the lifter's data. */
  system: string;
  /** The user message, already reduced to what the feature may send (for suggestions, decision 11's allow-list). */
  user: string;
  /** The most tokens the model may return. */
  maxOutputTokens: number;
  /** The reply's JSON Schema, for a provider that can be held to one. */
  schema: object;
  /** What the forced tool returns, for a provider that names one. */
  toolDescription: string;
}

export interface LlmStructuredResult {
  /** The model's answer: parsed JSON, or the raw text when it wasn't JSON. */
  output: unknown;
  /** Token counts, when the provider reports them. */
  inputTokens: number | null;
  outputTokens: number | null;
  /** The model stopped at `maxOutputTokens`, so `output` is cut off. */
  truncated: boolean;
}

/** The span around a structured call. Every attribute the caller adds must be a count or a flag. */
export interface LlmCallTrace {
  /** The tracer's (instrumentation scope's) name, such as `import-suggestions`. */
  tracer: string;
  /** The span's name, such as `import.suggestions.provider_call`. */
  span: string;
  /** The attribute namespace: the call records `<prefix>.provider`, `.input_tokens`, `.output_tokens` and `.truncated`. */
  prefix: string;
  /** More attributes, set when the span starts. */
  attributes?: Attributes;
}

export interface LlmCallOptions {
  /** How long the call may take before it's aborted and fails with reason `timeout`. */
  timeoutMs: number;
  /** Aborts the call, such as when the lifter leaves; it then fails with reason `error`. */
  signal?: AbortSignal | undefined;
  trace: LlmCallTrace;
}

/** Why a structured call failed. `cause` is the provider's error; log its type only, since its message can quote the request. */
export class LlmCallError extends Error {
  constructor(
    readonly reason: 'timeout' | 'error',
    readonly cause: unknown,
  ) {
    super(`LLM call failed (${reason})`);
    this.name = 'LlmCallError';
  }
}

/** An error's type, with the HTTP status when the SDK reports one; never its message. */
export function llmErrorName(err: unknown): string {
  if (err instanceof LlmCallError) return llmErrorName(err.cause);
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    return typeof status === 'number' ? `${err.name} (HTTP ${status})` : err.name;
  }
  return typeof err;
}

/** A tool the model may call in a conversation, as provider-neutral JSON Schema. */
export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** The provider sent arguments that weren't a JSON object; `args` is then `{}`. */
  argsMalformed?: boolean;
}

export type LlmTurn =
  | { type: 'tool_calls'; calls: LlmToolCall[] }
  | { type: 'no_calls'; text: string };

/** A tool-use conversation: the macrocycle planning agent's loop (ADR-016). */
export interface LlmConversation {
  /** Sends the conversation so far and returns the model's next turn, which joins the history. */
  turn(signal: AbortSignal): Promise<LlmTurn>;
  /** Adds the results of the last turn's tool calls. `content` is what the model reads. */
  appendToolResults(results: Array<{ id: string; content: string; isError: boolean }>): void;
}

export interface LlmConversationParams {
  system: string;
  user: string;
  tools: readonly LlmToolDefinition[];
  maxOutputTokens: number;
}

export interface ILlmClient {
  /** Who the lifter is told their data goes to, such as "Anthropic (claude-sonnet-4-6)". */
  readonly label: string;
  /** Short provider id for logs and spans: `anthropic` or `openai-compatible`. */
  readonly kind: string;
  /**
   * One structured call, with a deadline and a span. Rejects with `LlmCallError` when the deadline
   * passes, `options.signal` aborts or the provider fails.
   */
  complete(call: LlmStructuredCall, options: LlmCallOptions): Promise<LlmStructuredResult>;
  /** Starts a tool-use conversation. The caller owns its deadline, through each turn's signal. */
  startConversation(params: LlmConversationParams): LlmConversation;
}
