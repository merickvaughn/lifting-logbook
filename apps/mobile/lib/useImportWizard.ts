import { ApiClientError, type ApiClient } from '@lifting-logbook/api-client';
import { localToday } from '@lifting-logbook/core';
import type { CustomLiftResponse, WeightUnit } from '@lifting-logbook/types';
import { ImportStep, importWizardReducer, initialImportWizardState, type ImportTarget } from '@lifting-logbook/view-models/import';
import {
  createImportWizardHandlers,
  createImportWizardModeler,
  createImportWizardRefs,
  createOverwriteReads,
  type ImportRequestOpts,
  type ImportWizardContext,
  type ImportWizardPorts,
} from '@lifting-logbook/view-models/importWizard';
import { File, Paths } from 'expo-file-system';
import { useEffect, useMemo, useReducer, useState } from 'react';

import { useApiClient } from '../api';

/** A file as React Native's `FormData` sends it: a picked file's cached copy, or one the wizard wrote. */
export type ImportFile = { uri: string; name: string; type: string };

/** Where the lifter can import to, and what the wizard shows with it. */
export type ImportWizardProps = {
  /** The first is preselected: the active program. */
  programs: ImportTarget[];
  /** A read behind `programs` failed, so it may be missing some. */
  programsLoadFailed: boolean;
  /** Reads the programs again after a failed read. */
  onRetryLoad: () => void;
  unit: WeightUnit;
};

/**
 * A CSV the wizard sends in place of the picked file: a training-max file rebuilt from Review's
 * edits, or a Google Sheets tab. Written to the app's cache, which the system clears when it needs
 * the space. Each write gets a path of its own: a tab, its overview preview and the maxes file
 * rebuilt from it share a name, and one written over another would change what a later preview
 * reads, or what an upload still in flight sends (#3415 review).
 */
let writes = 0;
export function writeCsvFile(csv: string, name: string): ImportFile {
  // The name keeps the picked file's for the server; the cache path drops a separator it may hold.
  writes += 1;
  const file = new File(Paths.cache, `import-${writes}-${name.replace(/[\\/]/g, '_')}`);
  if (file.exists) file.delete();
  file.create();
  file.write(csv);
  return { uri: file.uri, name, type: 'text/csv' };
}

function errorSummary(e: unknown) {
  if (e instanceof ApiClientError) return { name: e.name, message: e.message, status: e.status, code: e.code };
  return e instanceof Error ? { name: e.name, message: e.message } : String(e);
}

/** The shared handlers' ports on the phone (#3279): this API client, a cached file, and a warning log. */
function mobilePorts(client: ApiClient): ImportWizardPorts<ImportFile> {
  return {
    client,
    // The app sends no telemetry yet; the op and ids go to the device log, never the file's text.
    // An API error's body can carry the file's rows, so only its name, message, status and code.
    logError: (operation, error, context) => console.warn(`[import] ${operation} failed`, context ?? {}, errorSummary(error)),
    today: () => localToday(),
    csvFile: writeCsvFile,
    fileName: (file) => file.name,
    readApiError: (e) =>
      e instanceof ApiClientError
        ? { status: e.status, code: e.code, body: e.body, withMessage: (message: string) => new ApiClientError(message, e.status, e.code) }
        : null,
    newAbortController: () => new AbortController(),
  };
}

/**
 * The import wizard on the phone: the web's reducer, handlers and model (#991, #3279), with this
 * app's API client and files. Each render's handlers read that render's state, as on the web.
 */
export function useImportWizard(props: ImportWizardProps, initialCustomLifts: CustomLiftResponse[]) {
  const client = useApiClient();
  const ports = useMemo(() => mobilePorts(client), [client]);
  const [state, dispatch] = useReducer(
    importWizardReducer<ImportFile, ImportRequestOpts>,
    undefined,
    () => initialImportWizardState<ImportFile, ImportRequestOpts>(props.programs[0]?.id ?? '', initialCustomLifts),
  );
  const [refs] = useState(createImportWizardRefs);
  const [modeler] = useState(createImportWizardModeler);
  const model = modeler(state, props.programs, localToday());
  const { programId, step } = state;

  // Leaving the Assign step aborts a pending suggestions request, and the question is asked again
  // on return; leaving the screen aborts it too.
  const pendingSuggestions = state.suggestState.phase === 'pending';
  const { suggestAbort } = refs;
  useEffect(() => {
    if (step === ImportStep.ASSIGN || !pendingSuggestions) return;
    suggestAbort.current?.abort();
    suggestAbort.current = null;
    dispatch({ type: 'set', patch: { suggestState: { phase: 'unasked' } } });
  }, [step, pendingSuggestions, suggestAbort]);
  useEffect(() => () => suggestAbort.current?.abort(), [suggestAbort]);

  const overwriteReads = useMemo(() => createOverwriteReads(programId, { dispatch, refs, ports }), [programId, refs, ports]);

  const ctx: ImportWizardContext<ImportFile> = { state, dispatch, refs, model, programs: props.programs, ports };
  const handlers = createImportWizardHandlers(ctx);

  // A Retry that reads the programs again: a list that was incomplete preselected a program the
  // lifter may not have made active, so once it loads, the active one (first) is chosen (#1115).
  const { programs, programsLoadFailed } = props;
  const [failedBefore, setFailedBefore] = useState(programsLoadFailed);
  const { selectProgram } = handlers.source;
  useEffect(() => {
    if (failedBefore === programsLoadFailed) return;
    setFailedBefore(programsLoadFailed);
    const first = programs[0];
    if (!programsLoadFailed && first) selectProgram(first.id);
  }, [programs, programsLoadFailed, failedBefore, selectProgram]);
  // And custom lifts read again replace the ones the first read missed.
  const [liftsSeen, setLiftsSeen] = useState(initialCustomLifts);
  useEffect(() => {
    if (liftsSeen === initialCustomLifts) return;
    setLiftsSeen(initialCustomLifts);
    dispatch({ type: 'customLiftsReplaced', latest: initialCustomLifts, droppedNames: new Map() });
  }, [initialCustomLifts, liftsSeen]);

  return { ...ctx, props, ...handlers, ...overwriteReads };
}

export type MobileImportWizard = ReturnType<typeof useImportWizard>;
