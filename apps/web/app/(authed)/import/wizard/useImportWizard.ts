import { useEffect, useMemo, useReducer, useState } from 'react';
import { ApiClientError, type CommitImportOpts } from '@lifting-logbook/api-client';
import type { CustomLiftResponse } from '@lifting-logbook/types';
import { ImportStep, importWizardReducer, initialImportWizardState } from '@lifting-logbook/view-models/import';
import {
  createImportWizardHandlers,
  createImportWizardModeler,
  createImportWizardRefs,
  createOverwriteReads,
  type ImportRequestOpts,
  type ImportWizardPorts,
} from '@lifting-logbook/view-models/importWizard';
import {
  assignImport,
  commitImport,
  createCustomLift,
  dryRunImport,
  fetchCustomLifts,
  fetchGoogleSheetWorkbook,
  fetchOverwriteCounts,
  fetchOverwriteRangeCounts,
  patchLiftMetadata,
  previewImport,
  suggestImport,
  undoImport,
} from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { csvFile } from '../SheetTabsStep';
import type { WizardContext, WizardProps, WizardState } from './types';

/** What the shared handlers use in the browser (#3279): the web API client, a `File`, and its error class. */
const WEB_PORTS: ImportWizardPorts<File> = {
  client: {
    previewImport,
    dryRunImport,
    commitImport,
    undoImport,
    assignImport,
    suggestImport,
    fetchCustomLifts: () => fetchCustomLifts(),
    createCustomLift,
    patchLiftMetadata,
    fetchGoogleSheetWorkbook,
    fetchOverwriteCounts,
    fetchOverwriteRangeCounts,
  },
  logError: logClientError,
  today: () => localToday(),
  csvFile,
  fileName: (file) => file.name,
  readApiError: (e) =>
    e instanceof ApiClientError
      ? { status: e.status, code: e.code, body: e.body, withMessage: (message) => new ApiClientError(message, e.status, e.code) }
      : null,
  newAbortController: () => new AbortController(),
};

// The shared handlers' request options must be the client's own, field for field: both have only
// optional fields, so a renamed or added client option would otherwise still type-check and be
// dropped without a word (#3285 review). This line fails the typecheck when they differ.
type Present<T> = { [K in keyof T]-?: Exclude<T[K], undefined> };
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const OPTS_MATCH_CLIENT: Same<Present<ImportRequestOpts>, Present<CommitImportOpts>> = true;
void OPTS_MATCH_CLIENT;

/**
 * The import wizard's state, what follows from it, and its handlers (#991). The state lives in
 * `importWizardReducer`, which is tested without React; the handlers and the model are shared with
 * the mobile wizard (#3279), and this hook holds them for a render.
 */
export function useImportWizard(props: WizardProps, initialCustomLifts: CustomLiftResponse[]) {
  const [state, dispatch] = useReducer(
    importWizardReducer<File, ImportRequestOpts>,
    undefined,
    (): WizardState => initialImportWizardState(props.programs[0]?.id ?? '', initialCustomLifts),
  );
  const [refs] = useState(createImportWizardRefs);
  const [modeler] = useState(createImportWizardModeler);
  const model = modeler(state, props.programs, localToday());
  const { programId, step } = state;

  // Leaving the Assign step aborts a pending suggestions request (decision 12), and the question
  // is asked again on return. Yes takes focus only as a fresh grouping first shows, so a return
  // from Preview focuses the heading, as every step does (#3506).
  const pendingSuggestions = state.suggestState.phase === 'pending';
  const { suggestAbort } = refs;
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

  // Stable per program, as the Assign step's effects call them.
  const { loadScopeCounts, loadRangeCounts } = useMemo(
    () => createOverwriteReads(programId, { dispatch, refs, ports: WEB_PORTS }),
    [programId, refs],
  );

  const ctx: WizardContext = { state, dispatch, refs, model, programs: props.programs, ports: WEB_PORTS };
  return { ...ctx, props, ...createImportWizardHandlers(ctx), loadScopeCounts, loadRangeCounts };
}

export type ImportWizardController = ReturnType<typeof useImportWizard>;
