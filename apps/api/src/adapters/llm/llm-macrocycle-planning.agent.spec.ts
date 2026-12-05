import { Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import type OpenAI from 'openai';
import type { RepositoryBundle } from '../../ports/factory';
import type { WithRlsContext } from '../../ports/IMacrocyclePlanningAgent';
import { AGENT_TOOLS, SYSTEM_PROMPT } from './agent-tools';
import { AnthropicLlmClient } from './anthropic-llm-client';
import { OpenAICompatibleLlmClient } from './openai-compatible-llm-client';
import { LlmMacrocyclePlanningAgent } from './llm-macrocycle-planning.agent';
import { buildMacrocyclePlanningAgent } from './macrocycle-planning-provider.factory';

const REQUEST = { program: 'p', goal: 'get stronger', macrocycleNum: 2 };
const PROPOSAL = { proposedChanges: [], overallReasoning: 'hold' };
/** Every tool fails, which the loop sends back as a tool result. */
const withContext: WithRlsContext = async (fn) => fn({} as RepositoryBundle);

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('LlmMacrocyclePlanningAgent on Anthropic (#1669)', () => {
  it('sends the tools and system prompt, replays the history, and returns the proposal', async () => {
    const create = jest
      .fn()
      .mockResolvedValueOnce({ content: [{ type: 'tool_use', id: 'u1', name: 'get_training_maxes', input: {} }] })
      .mockResolvedValueOnce({ content: [{ type: 'tool_use', id: 'u2', name: 'propose_macrocycle_plan', input: PROPOSAL }] });
    const client = new AnthropicLlmClient('claude-test', 'k', { client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> });

    const result = await new LlmMacrocyclePlanningAgent(client).plan(REQUEST, withContext);

    expect(result).toEqual({ ...PROPOSAL, partial: false });
    const first = create.mock.calls[0]?.[0] as { system: string; tools: Array<{ name: string; input_schema: unknown }>; max_tokens: number };
    expect(first.system).toBe(SYSTEM_PROMPT);
    expect(first.max_tokens).toBe(4096);
    expect(first.tools.map((t) => t.name)).toEqual(AGENT_TOOLS.map((t) => t.name));
    expect(first.tools[0]?.input_schema).toBe(AGENT_TOOLS[0]?.parameters);
    const second = create.mock.calls[1]?.[0] as { messages: Array<{ role: string; content: unknown }> };
    // The history array is the client's own and grows after the call, so read its first entries.
    expect(second.messages.slice(0, 3).map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(second.messages[2]?.content).toEqual([
      expect.objectContaining({ type: 'tool_result', tool_use_id: 'u1', is_error: true }),
    ]);
  });
});

describe('LlmMacrocyclePlanningAgent on an OpenAI-compatible server (#1669)', () => {
  const completion = (message: object) => ({ choices: [{ message, finish_reason: 'stop' }] });
  const clientWith = (create: jest.Mock) =>
    new OpenAICompatibleLlmClient('llama-test', 'http://localhost:11434/v1', 'ollama', {
      client: { chat: { completions: { create } } } as unknown as Pick<OpenAI, 'chat'>,
    });

  it('sends the tools as functions, replays tool results, and returns the proposal', async () => {
    const create = jest
      .fn()
      .mockResolvedValueOnce(completion({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_training_maxes', arguments: '{}' } }] }))
      .mockResolvedValueOnce(completion({ role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'propose_macrocycle_plan', arguments: JSON.stringify(PROPOSAL) } }] }));

    const result = await new LlmMacrocyclePlanningAgent(clientWith(create)).plan(REQUEST, withContext);

    expect(result).toEqual({ ...PROPOSAL, partial: false });
    const first = create.mock.calls[0]?.[0] as { tools: Array<{ type: string; function: { name: string } }>; tool_choice: string };
    expect(first.tool_choice).toBe('auto');
    expect(first.tools.every((t) => t.type === 'function')).toBe(true);
    const second = create.mock.calls[1]?.[0] as { messages: Array<{ role: string; tool_call_id?: string }> };
    expect(second.messages.slice(0, 4).map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(second.messages[3]?.tool_call_id).toBe('c1');
  });

  it('ends as partial, not an empty plan, when the proposal arguments are malformed', async () => {
    const create = jest.fn().mockResolvedValue(
      completion({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'propose_macrocycle_plan', arguments: '{not json' } }] }),
    );
    const result = await new LlmMacrocyclePlanningAgent(clientWith(create)).plan(REQUEST, withContext);
    expect(result).toMatchObject({ partial: true, partialReason: 'no_proposal', overallReasoning: 'Failed to parse propose_macrocycle_plan arguments.' });
  });

  it('sends malformed arguments on another tool as {}', async () => {
    const create = jest
      .fn()
      .mockResolvedValueOnce(completion({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_training_maxes', arguments: '{oops' } }] }))
      .mockResolvedValueOnce(completion({ role: 'assistant', content: 'done' }));
    const result = await new LlmMacrocyclePlanningAgent(clientWith(create)).plan(REQUEST, withContext);
    expect(create).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ partial: true, partialReason: 'no_proposal', overallReasoning: 'done' });
  });
});

describe('buildMacrocyclePlanningAgent', () => {
  it.each([
    ['anthropic', { MACROCYCLE_AGENT_PROVIDER: 'Anthropic', ANTHROPIC_API_KEY: 'k' }, AnthropicLlmClient, 'Anthropic (claude-sonnet-4-6)'],
    ['openai-compatible by default', {}, OpenAICompatibleLlmClient, 'llama3.1 at localhost:11434'],
  ])('builds the %s client with the default model', (_label, env, type, label) => {
    const agent = buildMacrocyclePlanningAgent(env as NodeJS.ProcessEnv) as LlmMacrocyclePlanningAgent;
    expect(agent.client).toBeInstanceOf(type);
    expect(agent.client.label).toBe(label);
  });
});
