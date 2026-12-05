import { Logger, Provider } from '@nestjs/common';
import { MACROCYCLE_PLANNING_AGENT } from '../../ports/tokens';
import { IMacrocyclePlanningAgent } from '../../ports/IMacrocyclePlanningAgent';
import { AnthropicLlmClient } from './anthropic-llm-client';
import { OpenAICompatibleLlmClient } from './openai-compatible-llm-client';
import { LlmMacrocyclePlanningAgent } from './llm-macrocycle-planning.agent';

const logger = new Logger('MacrocyclePlanningProviderFactory');

/**
 * The macrocycle planning agent (ADR-016). The SDKs keep their default retries, and the agent loop
 * retries a failed turn once more.
 */
export function buildMacrocyclePlanningAgent(env: NodeJS.ProcessEnv = process.env): IMacrocyclePlanningAgent {
  const provider = (env.MACROCYCLE_AGENT_PROVIDER ?? 'openai').toLowerCase();
  if (provider === 'anthropic') {
    logger.log('Using Anthropic macrocycle planning adapter');
    const model = env.MACROCYCLE_AGENT_MODEL ?? 'claude-sonnet-4-6';
    return new LlmMacrocyclePlanningAgent(new AnthropicLlmClient(model, env.ANTHROPIC_API_KEY));
  }
  logger.log(`Using OpenAI-compatible macrocycle planning adapter (provider="${provider}")`);
  const baseURL = env.MACROCYCLE_AGENT_BASE_URL ?? 'http://localhost:11434/v1';
  if (!env.MACROCYCLE_AGENT_BASE_URL) {
    logger.warn('MACROCYCLE_AGENT_BASE_URL is not set — defaulting to http://localhost:11434/v1 (Ollama dev mode)');
  }
  const model = env.MACROCYCLE_AGENT_MODEL ?? 'llama3.1';
  return new LlmMacrocyclePlanningAgent(
    new OpenAICompatibleLlmClient(model, baseURL, env.MACROCYCLE_AGENT_API_KEY ?? 'ollama'),
  );
}

export const macrocyclePlanningAgentProvider: Provider = {
  provide: MACROCYCLE_PLANNING_AGENT,
  useFactory: () => buildMacrocyclePlanningAgent(),
};
