import { Logger } from '@nestjs/common';
import type { ILlmClient } from '../../ports/ILlmClient';
import type {
  IMacrocyclePlanningAgent,
  MacrocyclePlanRequest,
  MacrocyclePlanResult,
  WithRlsContext,
} from '../../ports/IMacrocyclePlanningAgent';
import { AGENT_TOOLS, AgentLoopCallbacks, SYSTEM_PROMPT, buildUserMessage, isProposeTool, runPlan } from './agent-tools';

const MAX_OUTPUT_TOKENS = 4096;

/** The macrocycle planning agent (ADR-016) on any provider's `ILlmClient` (#1669). */
export class LlmMacrocyclePlanningAgent implements IMacrocyclePlanningAgent {
  private readonly logger = new Logger('MacrocyclePlanningAgent');

  constructor(readonly client: ILlmClient) {}

  async plan(request: MacrocyclePlanRequest, withContext: WithRlsContext): Promise<MacrocyclePlanResult> {
    return runPlan(() => this.makeCallbacks(request), withContext, request, {
      log: (m) => this.logger.log(m),
      warn: (m) => this.logger.warn(m),
    });
  }

  private makeCallbacks(request: MacrocyclePlanRequest): AgentLoopCallbacks {
    const conversation = this.client.startConversation({
      system: SYSTEM_PROMPT,
      user: buildUserMessage(request),
      tools: AGENT_TOOLS,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
    return {
      runTurn: async (signal) => {
        const turn = await conversation.turn(signal);
        // Malformed arguments on propose_macrocycle_plan end the plan as partial rather than
        // substituting an empty proposal; on any other tool they're sent as `{}`.
        if (turn.type === 'tool_calls' && turn.calls.some((c) => c.argsMalformed && isProposeTool(c.name))) {
          return { type: 'no_calls', text: 'Failed to parse propose_macrocycle_plan arguments.' };
        }
        return turn.type === 'tool_calls'
          ? { type: 'tool_calls', calls: turn.calls.map(({ id, name, args }) => ({ id, name, args })) }
          : turn;
      },
      appendResults: (results) =>
        conversation.appendToolResults(
          results.map(({ id, result }) => ({ id, content: JSON.stringify(result), isError: !result.ok })),
        ),
    };
  }
}
