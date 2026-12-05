import Anthropic from '@anthropic-ai/sdk';
import type {
  LlmConversation,
  LlmConversationParams,
  LlmStructuredCall,
  LlmStructuredResult,
  LlmTurn,
} from '../../ports/ILlmClient';
import { LlmClientBase } from './llm-client.base';

const TOOL_NAME = 'suggest';

/**
 * The Anthropic Messages API (#1669). A structured call is held to its schema by a forced tool
 * call; a conversation sends the tools and replays the history each turn.
 */
export class AnthropicLlmClient extends LlmClientBase {
  readonly kind = 'anthropic';
  readonly label: string;
  private readonly client: Pick<Anthropic, 'messages'>;

  /**
   * @param maxRetries the SDK's own retries; leave unset for the SDK's default. The suggestions
   *   allow none (decision 12).
   */
  constructor(
    private readonly model: string,
    apiKey: string | undefined,
    options: { maxRetries?: number; client?: Pick<Anthropic, 'messages'> } = {},
  ) {
    super();
    this.label = `Anthropic (${model})`;
    this.client =
      options.client ??
      new Anthropic({ apiKey, ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }) });
  }

  async send(call: LlmStructuredCall, signal: AbortSignal): Promise<LlmStructuredResult> {
    const response = await this.client.messages.create(
      {
        model: this.model,
        system: call.system,
        max_tokens: call.maxOutputTokens,
        messages: [{ role: 'user', content: call.user }],
        tools: [
          {
            name: TOOL_NAME,
            description: call.toolDescription,
            input_schema: call.schema as unknown as Anthropic.Messages.Tool.InputSchema,
          },
        ],
        tool_choice: { type: 'tool', name: TOOL_NAME },
      },
      { signal },
    );
    const use = response.content.find((b): b is Anthropic.Messages.ToolUseBlock => b.type === 'tool_use');
    return {
      output: use ? use.input : textOf(response.content),
      inputTokens: response.usage?.input_tokens ?? null,
      outputTokens: response.usage?.output_tokens ?? null,
      truncated: response.stop_reason === 'max_tokens',
    };
  }

  startConversation(params: LlmConversationParams): LlmConversation {
    const tools: Anthropic.Messages.Tool[] = params.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as unknown as Anthropic.Messages.Tool.InputSchema,
    }));
    const messages: Anthropic.Messages.MessageParam[] = [{ role: 'user', content: params.user }];

    return {
      turn: async (signal: AbortSignal): Promise<LlmTurn> => {
        const response = await this.client.messages.create(
          { model: this.model, system: params.system, messages, tools, max_tokens: params.maxOutputTokens },
          { signal },
        );
        messages.push({ role: 'assistant', content: response.content });

        const toolUses = response.content.filter(
          (b): b is Anthropic.Messages.ToolUseBlock => b.type === 'tool_use',
        );
        if (toolUses.length === 0) return { type: 'no_calls', text: textOf(response.content) };
        return {
          type: 'tool_calls',
          calls: toolUses.map((use) => ({
            id: use.id,
            name: use.name,
            args: (use.input ?? {}) as Record<string, unknown>,
          })),
        };
      },

      appendToolResults: (results) => {
        messages.push({
          role: 'user',
          content: results.map(({ id, content, isError }) => ({
            type: 'tool_result' as const,
            tool_use_id: id,
            content,
            is_error: isError,
          })),
        });
      },
    };
  }
}

function textOf(content: Anthropic.Messages.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}
