import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  ImportSuggestionsResponse,
} from '@lifting-logbook/types';
import {
  IMPORT_SUGGESTION_DEADLINE_MS,
  IMPORT_SUGGESTION_HOURLY_LIMIT,
  IMPORT_SUGGESTION_MAX_SETS,
} from '@lifting-logbook/types/values';
import type { SegmentedLiftHistory } from '@lifting-logbook/core';
import { RlsContextService } from '../adapters/prisma/rls-context.service';
import { IMPORT_TX_TIMEOUT_MS } from '../adapters/prisma/prisma-tx.util';
import { LlmCallError, llmErrorName, type ILlmClient, type LlmStructuredResult } from '../ports/ILlmClient';
import type { IImportSuggestionUsage } from '../ports/IImportSuggestionUsage';
import { IMPORT_SUGGESTION_USAGE, SUGGESTION_LLM_CLIENT } from '../ports/tokens';
import { SUGGESTION_RESPONSE_SCHEMA, SUGGESTION_SYSTEM_PROMPT } from './suggestion-prompt';
import { buildSuggestionPayload, type SuggestionProgram, type SuggestionRow } from './suggestion-payload';
import { validateSuggestions } from './suggestion-validation';

/** The most tokens the model may return (decision 11). */
export const SUGGESTION_MAX_OUTPUT_TOKENS = 2_000;

/** What the forced tool call returns, for a provider that names it. */
export const SUGGESTION_TOOL_DESCRIPTION = 'Return the suggestions for the lifter to review.';

/** What a suggestion request reads from the database: the file's rules grouping and its context. */
export interface SuggestionSource {
  segmented: SegmentedLiftHistory<SuggestionRow>;
  importDate: Date;
  programs: readonly SuggestionProgram[];
  exported: boolean;
  /** The lifter's names for their lifts by id, custom ones included. */
  liftNames: ReadonlyMap<string, string>;
}

/**
 * The import wizard's optional LLM suggestions (#1174, proposal decisions 11 and 12). The rules'
 * grouping is computed and returned by `mode=assign` without this; this only reads it.
 *
 * Database work runs in short transactions of its own, before the provider call, so no connection
 * is held while the model works (#518). The provider gets one call with a 60-second deadline and
 * no retries, and its answer is validated against the file's rows. Logs carry counts only: never
 * the payload, a prompt or a response.
 */
@Injectable()
export class ImportSuggestionsService {
  private readonly logger = new Logger(ImportSuggestionsService.name);

  constructor(
    @Inject(SUGGESTION_LLM_CLIENT) private readonly provider: ILlmClient | null,
    @Inject(IMPORT_SUGGESTION_USAGE) private readonly usage: IImportSuggestionUsage,
    private readonly rls: RlsContextService,
  ) {}

  /** Who suggestions go to, for the Assign response; null when they're off. */
  get providerLabel(): string | null {
    return this.provider?.label ?? null;
  }

  async suggest(params: {
    userId: string;
    notes: boolean;
    /** Reads the file's grouping. Runs in its own short transaction as the user. */
    load: () => Promise<SuggestionSource>;
    /** Aborts the provider call, such as when the lifter leaves the step. */
    signal?: AbortSignal;
    now?: Date;
  }): Promise<ImportSuggestionsResponse> {
    const started = Date.now();
    const provider = this.provider;
    if (!provider) {
      this.logger.log({ outcome: 'off' }, 'Import suggestions (#1174)');
      return { status: 'off' };
    }

    const source = await this.rls.withUserContext(params.load, IMPORT_TX_TIMEOUT_MS);
    const { segmented } = source;
    const built = buildSuggestionPayload(
      {
        segmented,
        importDate: source.importDate,
        programs: source.programs,
        exported: source.exported,
        notes: params.notes,
      },
      source.liftNames,
    );
    // Counts only: rows, lift names, notes, the payload and the response are the lifter's data.
    const counts = {
      provider: provider.kind,
      sessions: built.payload.sessions.length,
      stretches: segmented.stretches.length,
      flags: segmented.lone.length + built.payload.flags.unnumbered.length + segmented.conflicts.length,
      setsSent: built.sets,
      summarizedSessions: built.summarizedSessions,
      notesSent: params.notes,
    };
    const log = (fields: Record<string, unknown>) =>
      this.logger.log({ ...counts, ...fields, durationMs: Date.now() - started }, 'Import suggestions (#1174)');

    if (!built.fits) {
      log({ outcome: 'too-large' });
      return { status: 'too-large', sets: built.sets, limit: IMPORT_SUGGESTION_MAX_SETS };
    }

    // A lifter who left while the file was read hasn't reached the provider, so nothing is counted
    // (decision 3 counts a request once it's about to be sent). Nobody is waiting for the answer.
    if (params.signal?.aborted) {
      log({ outcome: 'aborted' });
      return { status: 'unavailable', reason: 'error' };
    }

    const now = params.now ?? new Date();
    const allowance = await this.usage.tryConsume(params.userId, now, IMPORT_SUGGESTION_HOURLY_LIMIT);
    if (!allowance.allowed) {
      log({ outcome: 'limited' });
      return {
        status: 'limited',
        retryAfterMinutes: Math.max(1, Math.ceil((allowance.retryAt.getTime() - now.getTime()) / 60_000)),
      };
    }

    const callStarted = Date.now();
    let result: LlmStructuredResult;
    // Only the provider call is caught: an error in validating its answer is this code's bug, not a
    // provider outage, and surfaces as a 500 with its stack.
    try {
      result = await provider.complete(
        {
          system: SUGGESTION_SYSTEM_PROMPT,
          user: JSON.stringify(built.payload),
          maxOutputTokens: SUGGESTION_MAX_OUTPUT_TOKENS,
          schema: SUGGESTION_RESPONSE_SCHEMA,
          toolDescription: SUGGESTION_TOOL_DESCRIPTION,
        },
        {
          timeoutMs: IMPORT_SUGGESTION_DEADLINE_MS,
          signal: params.signal,
          trace: {
            tracer: 'import-suggestions',
            span: 'import.suggestions.provider_call',
            prefix: 'import_suggestions',
            attributes: {
              'import_suggestions.sets_sent': built.sets,
              'import_suggestions.summarized_sessions': built.summarizedSessions,
              'import_suggestions.notes_sent': params.notes,
            },
          },
        },
      );
    } catch (err) {
      const reason = err instanceof LlmCallError ? err.reason : 'error';
      const fields = {
        ...counts,
        error: llmErrorName(err),
        providerMs: Date.now() - callStarted,
        durationMs: Date.now() - started,
      };
      // Leaving the step is ordinary navigation, not a failure.
      if (params.signal?.aborted) this.logger.log({ ...fields, outcome: 'aborted' }, 'Import suggestions (#1174)');
      else this.logger.warn({ ...fields, outcome: reason }, 'Import suggestions failed (#1174)');
      return { status: 'unavailable', reason };
    }

    const validated = validateSuggestions(result.output, segmented, built, source.exported);
    log({
      outcome: 'ready',
      providerMs: Date.now() - callStarted,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      truncated: result.truncated,
      suggestions: validated.suggestions.length,
      droppedMalformed: validated.dropped.malformed,
      droppedUnknownLift: validated.dropped['unknown-lift'],
      droppedOutOfRange: validated.dropped['out-of-range'],
    });
    return {
      status: 'ready',
      provider: provider.label,
      notesSent: params.notes,
      summarizedSessions: built.summarizedSessions,
      suggestions: validated.suggestions,
      dropped: validated.dropped,
    };
  }
}
