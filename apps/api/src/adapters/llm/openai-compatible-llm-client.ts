import OpenAI from 'openai';
import type {
  LlmConversation,
  LlmConversationParams,
  LlmStructuredCall,
  LlmStructuredResult,
  LlmToolCall,
  LlmTurn,
} from '../../ports/ILlmClient';
import { LlmClientBase } from './llm-client.base';

/**
 * An OpenAI-compatible chat completions server, such as local Ollama (#1669). A structured call
 * uses JSON mode: Ollama's compatibility layer confirms JSON mode but not `json_schema`, so the
 * schema is described in the prompt and the caller validates whatever comes back.
 */
export class OpenAICompatibleLlmClient extends LlmClientBase {
  readonly kind = 'openai-compatible';
  readonly label: string;
  private readonly client: Pick<OpenAI, 'chat'>;

  /**
   * @param apiKey the SDK refuses to start without one; a local server ignores it.
   * @param maxRetries the SDK's own retries; leave unset for the SDK's default. The suggestions
   *   allow none (decision 12).
   */
  constructor(
    private readonly model: string,
    baseURL: string,
    apiKey: string | undefined,
    options: { maxRetries?: number; client?: Pick<OpenAI, 'chat'> } = {},
  ) {
    super();
    this.label = labelOf(model, baseURL);
    this.client =
      options.client ??
      new OpenAI({
        baseURL,
        apiKey: apiKey ?? 'unused',
        ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
      });
  }

  async send(call: LlmStructuredCall, signal: AbortSignal): Promise<LlmStructuredResult> {
    const completion = await this.client.chat.completions.create(
      {
        model: this.model,
        messages: [
          { role: 'system', content: call.system },
          { role: 'user', content: call.user },
        ],
        response_format: { type: 'json_object' },
        max_tokens: call.maxOutputTokens,
      },
      { signal },
    );
    const choice = completion.choices[0];
    const content = choice?.message?.content ?? '';
    return {
      output: parseJson(content),
      inputTokens: completion.usage?.prompt_tokens ?? null,
      outputTokens: completion.usage?.completion_tokens ?? null,
      truncated: choice?.finish_reason === 'length',
    };
  }

  startConversation(params: LlmConversationParams): LlmConversation {
    const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = params.tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: params.system },
      { role: 'user', content: params.user },
    ];

    return {
      turn: async (signal: AbortSignal): Promise<LlmTurn> => {
        const completion = await this.client.chat.completions.create(
          { model: this.model, messages, tools, tool_choice: 'auto', max_tokens: params.maxOutputTokens },
          { signal },
        );
        const choice = completion.choices[0];
        if (!choice) return { type: 'no_calls', text: 'Agent returned no choices.' };

        const msg = choice.message;
        messages.push(msg);

        const calls: LlmToolCall[] = [];
        for (const tc of msg.tool_calls ?? []) {
          if (tc.type !== 'function') continue;
          try {
            calls.push({ id: tc.id, name: tc.function.name, args: JSON.parse(tc.function.arguments) as Record<string, unknown> });
          } catch {
            calls.push({ id: tc.id, name: tc.function.name, args: {}, argsMalformed: true });
          }
        }
        if (calls.length === 0) return { type: 'no_calls', text: msg.content ?? '' };
        return { type: 'tool_calls', calls };
      },

      appendToolResults: (results) => {
        for (const { id, content } of results) {
          messages.push({ role: 'tool', tool_call_id: id, content });
        }
      },
    };
  }
}

/**
 * The model and the server's host: never the path, and never credentials written into the URL.
 * The suggestions' factory only builds this client for an http(s) URL with a host; the planning
 * agent's URL isn't checked, so one that doesn't parse names the model alone.
 */
function labelOf(model: string, baseURL: string): string {
  try {
    return `${model} at ${new URL(baseURL).host}`;
  } catch {
    return model;
  }
}

/** The JSON a model returned, after any reasoning block before it; the text itself when it isn't JSON. */
function parseJson(content: string): unknown {
  const text = content.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
