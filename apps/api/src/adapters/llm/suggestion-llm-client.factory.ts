import { Logger, Provider } from '@nestjs/common';
import { SUGGESTION_LLM_CLIENT } from '../../ports/tokens';
import type { ILlmClient } from '../../ports/ILlmClient';
import { AnthropicLlmClient } from './anthropic-llm-client';
import { OpenAICompatibleLlmClient } from './openai-compatible-llm-client';

const logger = new Logger('SuggestionLlmClientFactory');

/**
 * The LLM client for the import wizard's suggestions (#1174, proposal decision 12) and the
 * supplement suggestions (#1381), or null when suggestions are off. The SDK retries nothing, since
 * decision 12 allows no retries. Unlike the planning agent's factory there's no default: nothing is called
 * unless `IMPORT_SUGGESTIONS_PROVIDER` names a provider and its settings are complete, so a
 * half-set configuration turns suggestions off rather than sending history somewhere unintended.
 *
 * - `IMPORT_SUGGESTIONS_PROVIDER`: `anthropic` or `openai-compatible`.
 * - `IMPORT_SUGGESTIONS_MODEL`: required.
 * - `IMPORT_SUGGESTIONS_BASE_URL`: required for `openai-compatible`, such as Ollama's
 *   `http://localhost:11434/v1`.
 * - `IMPORT_SUGGESTIONS_API_KEY`: the provider's key; `anthropic` falls back to `ANTHROPIC_API_KEY`,
 *   and is off when neither is set.
 */
export function buildSuggestionLlmClient(env: NodeJS.ProcessEnv = process.env): ILlmClient | null {
  const provider = (env.IMPORT_SUGGESTIONS_PROVIDER ?? '').trim().toLowerCase();
  if (provider === '') return null;
  const model = (env.IMPORT_SUGGESTIONS_MODEL ?? '').trim();
  if (model === '') {
    logger.warn('IMPORT_SUGGESTIONS_PROVIDER is set but IMPORT_SUGGESTIONS_MODEL is not, so import and supplement suggestions are off');
    return null;
  }
  const apiKey = env.IMPORT_SUGGESTIONS_API_KEY?.trim() || undefined;
  if (provider === 'anthropic') {
    // The SDK accepts a missing key until a request is sent, so check it here.
    const key = apiKey ?? (env.ANTHROPIC_API_KEY?.trim() || undefined);
    if (!key) {
      logger.warn('IMPORT_SUGGESTIONS_PROVIDER is anthropic but no API key is set, so import and supplement suggestions are off');
      return null;
    }
    logger.log(`Import suggestions use Anthropic (model ${model})`);
    return new AnthropicLlmClient(model, key, { maxRetries: 0 });
  }
  if (provider === 'openai-compatible') {
    const baseURL = (env.IMPORT_SUGGESTIONS_BASE_URL ?? '').trim();
    if (baseURL === '') {
      logger.warn('IMPORT_SUGGESTIONS_PROVIDER is openai-compatible but IMPORT_SUGGESTIONS_BASE_URL is not set, so import and supplement suggestions are off');
      return null;
    }
    // A base URL every call would fail on, such as `ollama-box:11434` (a scheme, no host) or one
    // with credentials (which fetch refuses), would offer suggestions that always come back
    // unavailable and use up the lifter's requests.
    if (!isHttpUrl(baseURL)) {
      logger.warn(
        'IMPORT_SUGGESTIONS_BASE_URL is not an http(s) URL with a host and no credentials (put a key in IMPORT_SUGGESTIONS_API_KEY), so import and supplement suggestions are off',
      );
      return null;
    }
    const adapter = new OpenAICompatibleLlmClient(model, baseURL, apiKey, { maxRetries: 0 });
    logger.log(`Import suggestions use ${adapter.label}`);
    return adapter;
  }
  logger.warn(`IMPORT_SUGGESTIONS_PROVIDER "${provider}" isn't anthropic or openai-compatible, so import and supplement suggestions are off`);
  return null;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.host !== '' &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false; // doesn't parse: the factory test's "not a url" case
  }
}

export const suggestionLlmClientProvider: Provider = {
  provide: SUGGESTION_LLM_CLIENT,
  useFactory: () => buildSuggestionLlmClient(),
};
