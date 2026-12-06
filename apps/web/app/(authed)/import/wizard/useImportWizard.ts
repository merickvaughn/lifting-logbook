import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { CommitImportOpts } from '@lifting-logbook/api-client';
import type { CustomLiftResponse, ImportSuggestionsResponse } from '@lifting-logbook/types';
import { ImportStep, importWizardReducer, initialImportWizardState } from '@lifting-logbook/view-models/import';
import { fetchOverwriteCounts, fetchOverwriteRangeCounts } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { createAssignActions } from './assignActions';
import { createCommitActions } from './commitActions';
import { createResets } from './resets';
import { createReviewActions } from './reviewActions';
import { createSourceActions } from './sourceActions';
import type { WizardContext, WizardProps, WizardRefs, WizardState } from './types';
import { useWizardModel } from './useWizardModel';

/**
 * The import wizard's state, what follows from it, and its handlers (#991). The state lives in
 * `importWizardReducer`, which is tested without React; this hook adds the requests.
 */
export function useImportWizard(props: WizardProps, initialCustomLifts: CustomLiftResponse[]) {
  const [state, dispatch] = useReducer(
    importWizardReducer<File, CommitImportOpts>,
    undefined,
    (): WizardState => initialImportWizardState(props.programs[0]?.id ?? '', initialCustomLifts),
  );
  const refs: WizardRefs = {
    previewGeneration: useRef(0),
    sessionCreatedLiftIds: useRef(new Set<string>()),
    scopesGeneration: useRef(0),
    rangeKey: useRef<string | null>(null),
    suggestAbort: useRef<AbortController | null>(null),
    suggestCache: useRef(new Map<string, ImportSuggestionsResponse>()),
  };
  const model = useWizardModel(state, props);
  const { programId, step } = state;

  // Leaving the Assign step aborts a pending suggestions request (decision 12), and the question
  // is asked again on return. Yes takes focus only as a fresh grouping first shows, so a return
  // from Preview keeps focus on Back.
  const pendingSuggestions = state.suggestState.phase === 'pending';
  const { suggestAbort, scopesGeneration, rangeKey } = refs;
  useEffect(() => {
    if (step === ImportStep.ASSIGN) return;
    dispatch({ type: 'set', patch: { suggestFocus: false } });
    if (!pendingSuggestions) return;
    suggestAbort.current?.abort();
    suggestAbort.current = null;
    dispatch({ type: 'set', patch: { suggestState: { phase: 'unasked' } } });
  }, [step, pendingSuggestions, suggestAbort]);
  // Unmounting the wizard aborts it too.
  useEffect(() => () => suggestAbort.current?.abort(), [suggestAbort]);

  // Reading what replacing would remove (#1182): all and imported history once Replace is picked,
  // and a range as the lifter sets it. A read the lifter has since moved on from is dropped.
  const loadScopeCounts = useCallback(() => {
    const generation = ++scopesGeneration.current;
    dispatch({ type: 'set', patch: { scopesRead: 'reading' } });
    void (async () => {
      try {
        const scopes = await fetchOverwriteCounts(programId);
        if (scopesGeneration.current !== generation) return;
        dispatch({ type: 'scopeCountsRead', scopes });
      } catch (e) {
        if (scopesGeneration.current !== generation) return;
        logClientError('fetchOverwriteCounts', e, { programId });
        dispatch({ type: 'set', patch: { scopesRead: 'failed' } });
      }
    })();
  }, [programId, scopesGeneration]);
  // A range read's state belongs to the days it read, so a failure isn't shown for days entered since.
  const loadRangeCounts = useCallback(
    (from: string, to: string) => {
      const key = `${from}|${to}`;
      rangeKey.current = key;
      dispatch({ type: 'set', patch: { rangeRead: { key, read: 'reading' } } });
      void (async () => {
        try {
          const range = await fetchOverwriteRangeCounts(programId, from, to);
          if (rangeKey.current !== key) return;
          dispatch({ type: 'rangeCountsRead', from, to, range });
        } catch (e) {
          if (rangeKey.current !== key) return;
          logClientError('fetchOverwriteRangeCounts', e, { programId });
          dispatch({ type: 'set', patch: { rangeRead: { key, read: 'failed' } } });
        }
      })();
    },
    [programId, rangeKey],
  );

  const ctx: WizardContext = { state, dispatch, refs, model, props };
  const resets = createResets(dispatch, refs);
  const assign = createAssignActions(ctx, resets);
  return {
    ...ctx,
    resets,
    assign,
    source: createSourceActions(ctx, resets),
    review: createReviewActions(ctx),
    commit: createCommitActions(ctx, assign),
    loadScopeCounts,
    loadRangeCounts,
  };
}

export type ImportWizardController = ReturnType<typeof useImportWizard>;
