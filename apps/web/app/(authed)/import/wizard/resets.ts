import type { WizardDispatch, WizardRefs } from './types';

/**
 * The wizard's resets: each clears its state through the reducer, and the requests and caches its
 * async handlers hold outside it.
 */
export function createResets(dispatch: WizardDispatch, refs: WizardRefs) {
  // A request still out is for the old grouping, so it's dropped.
  function abortSuggestions() {
    refs.suggestAbort.current?.abort();
    refs.suggestAbort.current = null;
  }

  // Overwrite-count reads and suggestions belong to the grouping they were made for.
  function forgetAssignRequests() {
    refs.rangeKey.current = null;
    refs.scopesGeneration.current++;
    abortSuggestions();
    refs.suggestCache.current.clear();
  }

  return {
    abortSuggestions,
    /** A fresh grouping asks again. */
    resetSuggestions() {
      abortSuggestions();
      dispatch({ type: 'suggestionsReset' });
    },
    clearAssign() {
      forgetAssignRequests();
      dispatch({ type: 'assignCleared' });
    },
    /** Marks the current preview replaced, so a request still out for it is dropped when it returns. */
    discardPreviewRequests() {
      refs.previewGeneration.current += 1;
      forgetAssignRequests();
    },
    /**
     * Every piece of state keyed to the previous preview's rows, cleared when a new preview
     * replaces them: the Back → re-pick destination path, and a column remap.
     */
    clearPreviewRowState() {
      refs.previewGeneration.current += 1;
      forgetAssignRequests();
      dispatch({ type: 'previewRowsCleared' });
    },
    /**
     * Clears everything tied to one file: shared by the full reset and by moving on to the next
     * queued Google Sheets tab, which keeps the workbook state. The bump stops an in-flight
     * create-lift from before it repopulating what this cleared (#911 review, third pass).
     */
    resetFileState() {
      refs.previewGeneration.current += 1;
      forgetAssignRequests();
      dispatch({ type: 'fileReset' });
    },
    reset() {
      refs.previewGeneration.current += 1;
      forgetAssignRequests();
      dispatch({ type: 'wizardReset' });
    },
  };
}

export type WizardResets = ReturnType<typeof createResets>;
