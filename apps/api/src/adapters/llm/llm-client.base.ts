import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  LlmCallError,
  llmErrorName,
  type ILlmClient,
  type LlmCallOptions,
  type LlmConversation,
  type LlmConversationParams,
  type LlmStructuredCall,
  type LlmStructuredResult,
} from '../../ports/ILlmClient';

/**
 * What every provider's client shares (#1669): the deadline, the caller's abort and the span around
 * a structured call. A provider implements `send`, the one request, and `startConversation`.
 */
export abstract class LlmClientBase implements ILlmClient {
  abstract readonly kind: string;
  abstract readonly label: string;

  /** The one request to the provider. Rejects when `signal` aborts or the provider fails. */
  abstract send(call: LlmStructuredCall, signal: AbortSignal): Promise<LlmStructuredResult>;

  abstract startConversation(params: LlmConversationParams): LlmConversation;

  async complete(call: LlmStructuredCall, options: LlmCallOptions): Promise<LlmStructuredResult> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new Error('deadline')), options.timeoutMs);
    const onAbort = () => deadline.abort(new Error('client-left'));
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });

    const { prefix } = options.trace;
    try {
      return await trace.getTracer(options.trace.tracer).startActiveSpan(options.trace.span, async (span) => {
        span.setAttribute(`${prefix}.provider`, this.kind);
        if (options.trace.attributes) span.setAttributes(options.trace.attributes);
        try {
          const out = await this.send(call, deadline.signal);
          if (out.inputTokens !== null) span.setAttribute(`${prefix}.input_tokens`, out.inputTokens);
          if (out.outputTokens !== null) span.setAttribute(`${prefix}.output_tokens`, out.outputTokens);
          span.setAttribute(`${prefix}.truncated`, out.truncated);
          return out;
        } catch (err) {
          // The error's type only: a provider's message can quote the request.
          span.setStatus({ code: SpanStatusCode.ERROR, message: llmErrorName(err) });
          throw err;
        } finally {
          span.end();
        }
      });
    } catch (err) {
      const timedOut = deadline.signal.aborted && (deadline.signal.reason as Error)?.message === 'deadline';
      throw new LlmCallError(timedOut ? 'timeout' : 'error', err);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }
}
