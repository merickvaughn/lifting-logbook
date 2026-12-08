import { LlmClientBase } from '../adapters/llm/llm-client.base';
import type { LlmConversation, LlmStructuredCall, LlmStructuredResult } from '../ports/ILlmClient';

/**
 * An `ILlmClient` whose one request is `send`, for service tests. The deadline, abort and span
 * around it are the real ones every provider's client shares (#1669).
 */
export class FakeLlmClient extends LlmClientBase {
  constructor(
    readonly send: (call: LlmStructuredCall, signal: AbortSignal) => Promise<LlmStructuredResult>,
    readonly kind = 'fake',
    readonly label = 'Fake model at test',
  ) {
    super();
  }

  startConversation(): LlmConversation {
    throw new Error('FakeLlmClient has no conversations');
  }
}
