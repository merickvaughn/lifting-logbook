import type {
  AssignLift,
  CustomLiftResponse,
  GoogleSheetWorkbookResponse,
  ImportAssignResponse,
  ImportBreakdown,
  ImportCommitResponse,
  ImportDryRunResponse,
  ImportErrorList,
  ImportGoalSpellingCollision,
  ImportKind,
  ImportOverwriteCounts,
  ImportOverwriteCountsResponse,
  ImportPreviewResponse,
  ImportSpellingCollision,
  ImportSuggestionsResponse,
  ImportUndoResponse,
  LiftClassification,
  LiftProgressionType,
} from '@lifting-logbook/types';
import { importErrorList } from '@lifting-logbook/core';
import { buildBreakdown } from './assignDraft';
import { columnOverridesKey, excludeKeyFor } from './importReview';
import { ImportStep, kindsForTarget, type ImportTarget } from './importSteps';
import {
  COUNTS_NOTICE,
  OVERWRITE_COUNTS_CHANGED,
  REGROUP_NOTICES,
  changedCounts,
  regroupFor,
  rowErrorsFrom,
  withoutOk,
  type ImportApiError,
} from './importWizardErrors';
import type { ImportWizardAction } from './importWizardActions';
import type { ImportWizardModel } from './importWizardModel';
import { defaultTabChoices, previewKey, type CompletedTab, type ImportWizardState, type QueuedTab } from './importWizardState';
import { suggestedLiftNames } from './liftSuggestions';
import { buildTrainingMaxesCsv, naturalKeyOf } from './trainingMaxCommit';

// The import wizard's request handlers (#991), shared by the web and mobile wizards (#3279). They
// take everything platform-specific as ports: the API client, the error log, the lifter's day, how
// to make a CSV file, and how to read an API error. Each app's hook holds the state and refs.

/** The options an import request takes; the same shape as the API client's `CommitImportOpts`. */
export interface ImportRequestOpts {
  overrides?: Record<string, string> | undefined;
  excludeKeys?: string[] | undefined;
  liftOverrides?: Record<number, string> | undefined;
  liftNames?: Record<string, string> | undefined;
  splitDest?: boolean | undefined;
  breakdown?: ImportBreakdown | undefined;
  today?: string | undefined;
  rememberLifts?: Record<string, string> | undefined;
}

type AssignOpts = Pick<ImportRequestOpts, 'overrides' | 'excludeKeys' | 'liftOverrides' | 'splitDest' | 'today'>;

/** A dry run's or commit's result: its counts, or the rows that block it. */
export type ImportCommitResult<T> = { ok: true; data: T } | ({ ok: false } & ImportErrorList);

/** A request the wizard can abort, as `AbortController` gives one. */
export interface ImportAbortHandle {
  readonly signal: { readonly aborted: boolean };
  abort(): void;
}

/** The API calls the wizard makes, with `F` the client's file handle. The API client has them all. */
export interface ImportWizardClient<F> {
  previewImport(
    program: string,
    file: F,
    destination?: ImportKind,
    opts?: Pick<ImportRequestOpts, 'overrides' | 'liftOverrides' | 'today'>,
  ): Promise<ImportPreviewResponse>;
  dryRunImport(
    program: string,
    file: F,
    destination: ImportKind,
    opts?: ImportRequestOpts,
  ): Promise<ImportCommitResult<ImportDryRunResponse>>;
  commitImport(
    program: string,
    file: F,
    destination: ImportKind,
    opts?: ImportRequestOpts,
  ): Promise<ImportCommitResult<ImportCommitResponse>>;
  undoImport(program: string, batchId: string, today: string): Promise<ImportUndoResponse>;
  assignImport(program: string, file: F, opts?: AssignOpts): Promise<ImportAssignResponse>;
  suggestImport(
    program: string,
    file: F,
    opts: AssignOpts & { notes: boolean },
    signal?: ImportAbortHandle['signal'],
  ): Promise<ImportSuggestionsResponse>;
  fetchCustomLifts(): Promise<CustomLiftResponse[]>;
  createCustomLift(body: {
    name: string;
    classification: LiftClassification;
  }): Promise<{ ok: true; data: CustomLiftResponse } | { ok: false; conflictMessage: string }>;
  patchLiftMetadata(lift: string, body: { progression: LiftProgressionType }): Promise<unknown>;
  fetchGoogleSheetWorkbook(program: string, url: string): Promise<GoogleSheetWorkbookResponse>;
  fetchOverwriteCounts(program: string): Promise<ImportOverwriteCountsResponse>;
  fetchOverwriteRangeCounts(program: string, from: string, to: string): Promise<ImportOverwriteCounts>;
}

/** Everything platform-specific the handlers use. */
export interface ImportWizardPorts<F> {
  client: ImportWizardClient<F>;
  /** Reports a failed request. Context carries ids and op details only, never the file's text. */
  logError(operation: string, error: unknown, context?: Record<string, unknown>): void;
  /** The lifter's local day, `YYYY-MM-DD`. */
  today(): string;
  /** A CSV file holding `csv`, named `name`: a rebuilt training-max file, or a Google Sheets tab. */
  csvFile(csv: string, name: string): F;
  fileName(file: F): string;
  /** The status, code and body of an error the API client threw for a refused request, else null. */
  readApiError(error: unknown): ImportApiError | null;
  newAbortController(): ImportAbortHandle;
}

/** A value the handlers read after an `await`, held outside the state, as a React ref is. */
export interface ImportRef<T> {
  current: T;
}

/**
 * What the wizard's async handlers coordinate through, outside its state: values read after an
 * `await` to tell whether what the request was for is still current, and requests to abort.
 */
export interface ImportWizardRefs {
  /**
   * Bumped every time a preview is stored or discarded. A handler reads it after an `await` to
   * detect that the preview it was acting on has since been replaced (Back → re-pick destination
   * mid-request), and bails out instead of writing to rows that no longer exist (#911 review).
   */
  previewGeneration: ImportRef<number>;
  /**
   * Every lift id created by this wizard session. Scopes the 409 branch's merge (#921): a lift the
   * refetch doesn't know about is kept only if this session created it, so one deleted elsewhere
   * isn't resurrected.
   */
  sessionCreatedLiftIds: ImportRef<Set<string>>;
  /** The overwrite-scope read in flight: a read the lifter has since moved on from is dropped. */
  scopesGeneration: ImportRef<number>;
  /** The overwrite-range read in flight, by its days. */
  rangeKey: ImportRef<string | null>;
  suggestAbort: ImportRef<ImportAbortHandle | null>;
  /** Ready suggestions by Review request and notes choice, for this file. */
  suggestCache: ImportRef<Map<string, ImportSuggestionsResponse>>;
}

/** Fresh refs for one wizard instance. */
export function createImportWizardRefs(): ImportWizardRefs {
  return {
    previewGeneration: { current: 0 },
    sessionCreatedLiftIds: { current: new Set<string>() },
    scopesGeneration: { current: 0 },
    rangeKey: { current: null },
    suggestAbort: { current: null },
    suggestCache: { current: new Map<string, ImportSuggestionsResponse>() },
  };
}

/** A request the commit, dry run, Assign or suggestions call takes. */
export type ImportRequest<F> = { file: F; opts?: ImportRequestOpts };

/** What each step's handlers are built from. */
export interface ImportWizardContext<F> {
  state: ImportWizardState<F, ImportRequestOpts>;
  dispatch: (action: ImportWizardAction<F, ImportRequestOpts>) => void;
  refs: ImportWizardRefs;
  model: ImportWizardModel;
  /** Where this user can import to. */
  programs: readonly ImportTarget[];
  ports: ImportWizardPorts<F>;
}

const messageOf = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * The wizard's resets: each clears its state through the reducer, and the requests and caches its
 * async handlers hold outside it.
 */
export function createImportWizardResets<F>(
  dispatch: ImportWizardContext<F>['dispatch'],
  refs: ImportWizardRefs,
) {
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

export type ImportWizardResets = ReturnType<typeof createImportWizardResets>;

/** The request a commit would send for the lifter's current Review choices. */
export function buildCommitRequest<F>({ state, model, ports }: ImportWizardContext<F>, sourceFile: F): ImportRequest<F> {
  const { destination, previewBody, resolveLiftValue, rowLiftText, columns } = model;
  const { excludedKeys, reviewMaxes } = state;
  const deltas = previewBody?.deltas ?? [];
  if (destination === 'training-maxes' && reviewMaxes !== null) {
    // Rebuild CSV from the edited maxes list so that inline weight edits and excluded rows are
    // authoritative at commit time. The rebuilt file leaves out an excluded row and its lift's
    // older rows, so excludeKeys isn't sent on top. The rows Review doesn't list go back in, so
    // the server counts them as skipped (#1128).
    const csv = buildTrainingMaxesCsv(reviewMaxes, deltas, excludedKeys, ports.today(), model.mappedMaxLifts);
    // No column overrides: this CSV has canonical headers and rows from a preview that already
    // applied them. Sending them again would rename columns twice.
    return { file: ports.csvFile(csv, ports.fileName(sourceFile)) };
  }
  const liftOverridesRecord: Record<number, string> = {};
  // Walks the CURRENT preview's rows, so an override left over from a discarded preview is never
  // sent (#911 review, second pass), nor one for a row the lifter excluded (third pass). A row
  // with no override still goes through resolveLiftValue: its file text may differ from a known
  // name only by case, which the server's exact-case lookup rejects.
  for (const d of deltas) {
    if (d.status !== 'ambiguous' || d.rowIndex === undefined || excludedKeys.has(d.key)) continue;
    const resolved = resolveLiftValue(rowLiftText(d));
    if (resolved) liftOverridesRecord[d.rowIndex] = resolved;
  }
  // A goal file's only overrides are rows kept as custom lifts, none of them ambiguous (#1169).
  // An excluded row's stays out: if its lift was since deleted, the commit would reject it.
  if (destination === 'strength-goals') {
    for (const d of deltas) {
      const lift = d.rowIndex !== undefined ? state.liftOverrides.get(d.rowIndex) : undefined;
      if (lift && d.rowIndex !== undefined && !excludedKeys.has(d.key)) liftOverridesRecord[d.rowIndex] = lift;
    }
  }
  // A complex's delta covers all its rows, so it has no rowIndex, and its key is the complex's
  // name as is: stripping a "#2" from it would miss a complex named "Complex #2" (#1514). A
  // custom lift's delta is keyed by its name the same way (#1531), a saved group's (#1742), and a
  // program-day group's by its day and lifts (#1845).
  const excludeKeys = deltas
    .filter((d) => excludedKeys.has(d.key))
    .map((d) =>
      destination === 'complexes' || destination === 'custom-lifts' || destination === 'groups' || destination === 'day-groups'
        ? d.key
        : excludeKeyFor(d),
    );
  const overrides = columns.overridesRecord;
  return {
    file: sourceFile,
    opts: {
      overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
      excludeKeys: excludeKeys.length > 0 ? excludeKeys : undefined,
      liftOverrides: Object.keys(liftOverridesRecord).length > 0 ? liftOverridesRecord : undefined,
      // A name whose rows are all excluded is left out (#1575).
      liftNames: model.mappedUnknownLifts.size > 0 ? Object.fromEntries(model.mappedUnknownLifts) : undefined,
      // Always, so a 1RM row goes to training maxes whether or not it was remapped.
      splitDest: destination === 'lift-records',
    },
  };
}

/**
 * The request for the lifter's Review choices. The commit is blocked until unresolved rows are
 * fixed, and they'd fail a dry run or the Assign call too, so those count the file around them.
 */
export function reviewRequest<F>(ctx: ImportWizardContext<F>, sourceFile: F): ImportRequest<F> {
  const request = buildCommitRequest(ctx, sourceFile);
  const unresolved = (ctx.model.previewBody?.deltas ?? []).filter(
    (d) =>
      !ctx.state.excludedKeys.has(d.key) &&
      (d.status === 'incomplete' || ctx.model.reviewCounts.needsLiftKeys.has(d.key)),
  );
  return unresolved.length > 0
    ? {
        ...request,
        opts: { ...request.opts, excludeKeys: [...(request.opts?.excludeKeys ?? []), ...unresolved.map(excludeKeyFor)] },
      }
    : request;
}

/**
 * The handlers from choosing a file through to Review: previewing it, the Google Sheets tab queue,
 * and the preview Review takes again when a column was remapped.
 */
export function createSourceActions<F>(ctx: ImportWizardContext<F>, resets: ImportWizardResets) {
  const { state, dispatch, model, programs, ports } = ctx;
  const { client } = ports;
  const { programId, file } = state;
  const { destination } = model;

  // A template can't take a program file, so moving to one unchecks any tab chosen as one.
  function selectProgram(id: string) {
    dispatch({ type: 'programSelected', id, kinds: kindsForTarget(programs.find((p) => p.id === id)) });
  }

  // `source` defaults to the file in state; a Google Sheets tab passes its file directly because
  // the dispatch that queued it hasn't re-rendered yet, plus the overview's preview of it when one
  // is ready, so it isn't uploaded again.
  async function analyze(
    override?: ImportKind,
    source: F | null = file,
    cached?: ImportPreviewResponse,
  ): Promise<ImportPreviewResponse | null> {
    if (!programId || !source) return null;
    dispatch({ type: 'requestStarted', clearError: true });
    try {
      const res = cached ?? (await client.previewImport(programId, source, override, { today: ports.today() }));
      resets.discardPreviewRequests();
      dispatch({ type: 'previewLoaded', res });
      return res;
    } catch (e) {
      ports.logError('previewImport', e, { programId });
      dispatch({ type: 'requestFailed', message: messageOf(e, 'Preview failed') });
      return null;
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  async function handleAnalyze() {
    dispatch({ type: 'stepSet', step: ImportStep.ANALYZING });
    const res = await analyze();
    dispatch({ type: 'stepSet', step: res ? ImportStep.CLASSIFY : ImportStep.SOURCE });
  }

  async function handlePickDestination(kind: ImportKind) {
    dispatch({ type: 'stepSet', step: ImportStep.ANALYZING });
    const res = await analyze(kind);
    dispatch({ type: 'stepSet', step: res ? ImportStep.MAP_COLUMNS : ImportStep.CLASSIFY });
  }

  async function handleFetchSheet() {
    if (!programId || !state.sheetUrl.trim()) return;
    dispatch({ type: 'requestStarted', clearError: true });
    try {
      const { tabs } = await client.fetchGoogleSheetWorkbook(programId, state.sheetUrl.trim());
      dispatch({ type: 'workbookFetched', tabs, choices: defaultTabChoices(tabs) });
    } catch (e) {
      ports.logError('fetchGoogleSheetWorkbook', e, { programId });
      dispatch({ type: 'requestFailed', message: messageOf(e, 'Could not fetch the Google Sheet') });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  // Runs one queued Google Sheets tab through the regular per-file flow, skipping Classify since
  // the destination was already chosen per tab. A failure returns to Source with the queue and
  // completed tabs kept, so "Import N tabs" resumes with only the tabs not yet committed.
  async function startTab(queue: QueuedTab[], index: number) {
    const tab = queue[index];
    if (!tab) return;
    const tabAsFile = ports.csvFile(tab.csv, `${tab.name}.csv`);
    // tabPreviews is emptied by every commit, so a preview found here predates no commit.
    const overview = state.tabPreviews[previewKey(state.workbookId, programId, tab.name, tab.kind)];
    dispatch({ type: 'set', patch: { tabIndex: index, file: tabAsFile } });
    dispatch({ type: 'stepSet', step: ImportStep.ANALYZING });
    const res = await analyze(tab.kind, tabAsFile, overview?.status === 'ready' ? overview.res : undefined);
    dispatch({ type: 'stepSet', step: res ? ImportStep.MAP_COLUMNS : ImportStep.SOURCE });
  }

  async function handleStartSheetImport() {
    // Import in the workbook's tab order, as listed in the overview table.
    dispatch({ type: 'set', patch: { tabQueue: model.pendingSheetTabs } });
    await startTab(model.pendingSheetTabs, 0);
  }

  async function handleNextTab() {
    const current = state.tabQueue[state.tabIndex];
    if (current && state.commitResult) {
      const tab: CompletedTab = {
        name: current.name,
        workbookId: state.workbookId,
        kind: current.kind,
        programId,
        result: state.commitResult,
        batchId: state.batchId,
        undo: state.undoResult,
      };
      dispatch({ type: 'tabCompleted', tab });
    }
    resets.resetFileState();
    await startTab(state.tabQueue, state.tabIndex + 1);
  }

  async function handleUndoCompletedTab(entry: CompletedTab) {
    if (!entry.batchId || entry.undo) return;
    dispatch({ type: 'requestStarted', clearError: false });
    try {
      // The program the tab was committed to, which the selector may no longer show.
      const undo = await client.undoImport(entry.programId, entry.batchId, ports.today());
      dispatch({ type: 'completedTabUndone', entry, undo });
    } catch (e) {
      ports.logError('undoImport', e, { programId: entry.programId, batchId: entry.batchId });
      dispatch({ type: 'requestFailed', message: messageOf(e, 'Undo failed') });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  async function enterReview() {
    let rows = model.previewBody;
    let rowsReplaced = false;
    let editsDiscarded = false;
    // The file was previewed before this step, so a column remapped here isn't in that preview.
    // The commit does apply it, so Review's rows and the commit gate would disagree with the
    // commit: a remapped Lift column would block every row as needing a lift (#1114). Unchanged
    // remaps keep the lifter's Review work.
    const overrides = model.columns.overridesRecord;
    const overridesKey = columnOverridesKey(overrides);
    if (programId && file && destination && overridesKey !== state.previewedColumnOverrides) {
      dispatch({ type: 'requestStarted', clearError: true });
      try {
        const res = await client.previewImport(programId, file, destination, { overrides, today: ports.today() });
        dispatch({ type: 'previewReplaced', res });
        // A new preview means new rows, so Review's edits can't carry over. Say so: an exclusion
        // that silently vanished would write a row the lifter removed.
        editsDiscarded = state.excludedKeys.size > 0 || state.reviewEdited || state.forgottenLifts.size > 0;
        resets.clearPreviewRowState();
        dispatch({ type: 'set', patch: { previewedColumnOverrides: overridesKey } });
        rows = res.preview;
        rowsReplaced = true;
      } catch (e) {
        ports.logError('previewImport', e, { programId });
        dispatch({ type: 'requestFailed', message: messageOf(e, 'Preview failed') });
        return;
      } finally {
        dispatch({ type: 'requestEnded' });
      }
    }
    dispatch({
      type: 'reviewEntered',
      rows,
      rowsReplaced,
      editsDiscarded,
      destination,
      suggested: rows
        ? suggestedLiftNames(rows.deltas, destination, model.lifts.exact, rows.unknownLifts)
        : new Map<string, string>(),
      resolvedSpellings: new Map(
        (rows?.unknownLifts ?? []).flatMap(({ spelling }) => {
          const lift = model.resolveLiftValue(spelling);
          return lift === undefined ? [] : [[spelling, lift] as const];
        }),
      ),
    });
  }

  return {
    selectProgram,
    handleAnalyze,
    handlePickDestination,
    handleFetchSheet,
    handleStartSheetImport,
    handleNextTab,
    handleUndoCompletedTab,
    enterReview,
  };
}

/**
 * Review's handlers that reach the server: creating a lift for an ambiguous row (#911), and
 * keeping a spelling-collision row as a custom lift (#1135, #1169).
 */
export function createReviewActions<F>(ctx: ImportWizardContext<F>) {
  const { state, dispatch, refs, model, ports } = ctx;
  const { client } = ports;
  const { programId, file, excludedKeys } = state;
  const deltas = model.previewBody?.deltas ?? [];

  // Re-reads the list after a 409, returning what the server sent. Ungated by previewGeneration,
  // like the create-success branch: a freshly refetched list is server truth, whatever became of
  // this preview (#911 review, fifth pass). The reducer merges it with lifts this session created
  // that the refetch may have raced (#921).
  async function refetchCustomLifts(): Promise<CustomLiftResponse[]> {
    const fetched = await client.fetchCustomLifts();
    dispatch({ type: 'customLiftsRefetched', fetched, sessionCreated: refs.sessionCreatedLiftIds.current });
    return fetched;
  }

  // Creates `name` as a new custom lift and resolves this (and every matching) ambiguous row to
  // it. Only ever fires on an explicit click (#911), never from typing: a value that already
  // matches a known name would either 409 or create an unreachable shadowed lift.
  async function handleCreateLift(
    name: string,
    matchOriginalLift: string,
    rowIndex: number,
    classification: LiftClassification,
  ) {
    // Read again after each `await` to detect a preview replaced mid-request, and bail out rather
    // than write overrides keyed to rows from a discarded preview (#911 review, second pass).
    const startGeneration = refs.previewGeneration.current;
    const resolveRows = (liftId: string) =>
      dispatch({ type: 'liftResolved', deltas, excludedKeys, matchOriginalLift, liftId, rowIndex });

    dispatch({ type: 'createStarted', rowIndex, classification, name });
    try {
      const result = await client.createCustomLift({ name, classification });
      if (!result.ok) {
        if (refs.previewGeneration.current !== startGeneration) return; // preview discarded mid-request
        // 409: a lift with this name already exists, or the name is reserved. Re-fetch the live
        // list rather than search local state, which can be stale: two rows sharing this name
        // each get their own Create button, and a lift created in another tab was never local
        // (#911 review). The refetch runs even for a reserved name (#917 review), which no custom
        // lift can have.
        let latest: CustomLiftResponse[] | null = null;
        let refetchFailed = false;
        try {
          latest = await refetchCustomLifts();
        } catch (fetchErr) {
          refetchFailed = true;
          // Never `name`: it is free text from the lifter's file, and the beacon becomes a
          // retained span (CLAUDE.md Observability, #783).
          ports.logError('fetchCustomLifts', fetchErr, { programId, rowIndex });
        }
        // The rows are preview-keyed again from here (#911 review, sixth pass).
        if (refs.previewGeneration.current !== startGeneration) return;
        const existing = latest?.find((c) => c.name === name);
        if (existing) {
          resolveRows(existing.id);
          dispatch({ type: 'createDraftCleared', rowIndex });
          return;
        }
        // "Couldn't confirm" isn't the same claim as a collision, and the server's own conflict
        // message tells a duplicate from a reserved name (#911 review, second and eighth passes; #917).
        dispatch({
          type: 'createDraftFailed',
          rowIndex,
          error: refetchFailed ? "Couldn't confirm whether this name already exists — try again." : result.conflictMessage,
        });
        return;
      }
      // Ungated: a created lift is real, persisted data, which must reach local state even if the
      // lifter has since hit Back (#911 review, fourth pass). Recorded with its creation, so a
      // sibling row's 409 merge can tell it from a lift deleted elsewhere (#921 review).
      refs.sessionCreatedLiftIds.current.add(result.data.id);
      dispatch({ type: 'customLiftAdded', lift: result.data });
      if (refs.previewGeneration.current !== startGeneration) return; // preview discarded mid-request
      resolveRows(result.data.id);
      dispatch({ type: 'createDraftCleared', rowIndex });
    } catch (e) {
      // Logged before the generation check, so a real POST failure always reaches Observability
      // (#911 review, eighth pass). Never `name`.
      ports.logError('createCustomLift', e, { programId, rowIndex });
      if (refs.previewGeneration.current !== startGeneration) return; // preview discarded mid-request
      dispatch({ type: 'createDraftFailed', rowIndex, error: messageOf(e, 'Failed to create lift') });
    }
  }

  // Holds `busy` for the whole request. That blocks Back, Next and the other Keep buttons, so what
  // this applies can't land on a replaced preview, be left out of the commit Next would freeze, or
  // race another Keep. Returns the error to show, if any.
  async function handleKeepAsCustom(
    noun: 'max' | 'goal',
    name: string,
    classification: LiftClassification,
    apply: (lift: CustomLiftResponse) => string | null | Promise<string | null>,
  ): Promise<string | null> {
    dispatch({ type: 'requestStarted', clearError: false });
    try {
      const result = await client.createCustomLift({ name, classification });
      if (result.ok) {
        refs.sessionCreatedLiftIds.current.add(result.data.id);
        dispatch({ type: 'customLiftAdded', lift: result.data });
        return await apply(result.data);
      }
      // An earlier import left this lift behind, as a Keep creates it before the commit.
      let existing: CustomLiftResponse | undefined;
      try {
        existing = (await refetchCustomLifts()).find((lift) => lift.name === name);
      } catch (e) {
        ports.logError('fetchCustomLifts', e, { programId, source: 'spelling-collision' });
      }
      if (!existing) return result.conflictMessage;
      const reusedId = existing.id;
      // Reusing it here would replace, or repeat, the max this import already has for it.
      if (state.reviewMaxes?.some((max) => max.lift === reusedId) || deltas.some((d) => naturalKeyOf(d) === reusedId)) {
        return `${name} already has a ${noun} in this import. Try another name.`;
      }
      return await apply(existing);
    } catch (e) {
      // No lift name in the context: it is free text from the lifter's file.
      ports.logError('createCustomLift', e, { programId, source: 'spelling-collision' });
      return 'Could not create the lift. Try again.';
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  function keepMaxRow(collision: ImportSpellingCollision, row: ImportSpellingCollision['rows'][number]) {
    return (lift: CustomLiftResponse) => {
      dispatch({ type: 'collisionRowKept', collision, row, lift });
      return null;
    };
  }

  // A goal file has no editable list to move the row on, so the kept rows go in as overrides and
  // the server previews the result: the rows' labels and kinds, and any collision left (#1169).
  // That renumbers the `#N` keys, so exclusions follow their rows across. Returns the error to
  // show, if any.
  async function keepGoalRow(
    row: ImportGoalSpellingCollision['rows'][number],
    lift: CustomLiftResponse,
  ): Promise<string | null> {
    if (!programId || !file) return 'Could not update the preview. Try again.';
    const overrides = new Map(state.liftOverrides);
    for (const rowIndex of row.rowIndexes) overrides.set(rowIndex, lift.id);
    try {
      const res = await client.previewImport(programId, file, 'strength-goals', {
        overrides: model.columns.overridesRecord,
        liftOverrides: Object.fromEntries(overrides),
      });
      const newDeltas = res.preview?.deltas;
      if (!newDeltas) throw new Error(res.errors[0]?.message ?? 'Preview returned no rows');
      // A successful create can name a lift another row already spells, which merges them and
      // would lose that row's goal.
      if (newDeltas.filter((d) => naturalKeyOf(d) === lift.id).length > row.rowIndexes.length) {
        return `${lift.name} already has a goal in this import. Try another name.`;
      }
      const excludedRows = new Set(model.previewBody?.deltas.filter((d) => excludedKeys.has(d.key)).map((d) => d.rowIndex));
      dispatch({ type: 'goalRowKept', overrides, res, excludedRows });
      return null;
    } catch (e) {
      ports.logError('previewImport', e, { programId, source: 'spelling-collision' });
      return 'Could not update the preview. Try again.';
    }
  }

  return { handleCreateLift, handleKeepAsCustom, keepMaxRow, keepGoalRow };
}

/** The Assign step's handlers (#1256): loading the grouping, lift saves and suggestions. */
export function createAssignActions<F>(ctx: ImportWizardContext<F>, resets: ImportWizardResets) {
  const { state, dispatch, refs, model, ports } = ctx;
  const { client } = ports;
  const { programId, file } = state;

  async function saveLiftProgression(lift: AssignLift, progression: LiftProgressionType) {
    dispatch({ type: 'liftSaveStarted', name: lift.name, progression });
    try {
      await client.patchLiftMetadata(lift.metadataLift, { progression });
      dispatch({ type: 'liftConfirmed', name: lift.name, progression });
    } catch (e) {
      // A message the api-client builds names the request path, and so the lift: the file's lift
      // names are the lifter's data (proposal Observability), so only the status is reported.
      const api = ports.readApiError(e);
      const message = `Saving a lift progression failed (${api?.status})`;
      const reported = api ? (api.withMessage?.(message) ?? new Error(message)) : e;
      ports.logError('patchLiftMetadata', reported, { step: 'import-assign' });
      dispatch({ type: 'liftSaveFailed', name: lift.name });
    } finally {
      dispatch({ type: 'liftSaveEnded', name: lift.name });
    }
  }

  // Fetches the Assign step's grouping for the Review request and starts a fresh draft of it.
  // Returns false if the call failed.
  async function loadAssign(notice: string | null): Promise<boolean> {
    if (!programId || !file) return false;
    const request = reviewRequest(ctx, file);
    const startGeneration = refs.previewGeneration.current;
    dispatch({ type: 'set', patch: { assignErrors: null } });
    dispatch({ type: 'requestStarted', clearError: true });
    try {
      const res = await client.assignImport(programId, request.file, { ...request.opts, today: ports.today() });
      if (refs.previewGeneration.current !== startGeneration) return false; // preview discarded mid-request
      resets.abortSuggestions();
      // After a mismatch, focus goes to the step's heading instead of the suggestions' Yes.
      dispatch({
        type: 'assignLoaded',
        res,
        key: JSON.stringify(request.opts ?? {}),
        notice,
        focusYes: !REGROUP_NOTICES.has(notice),
      });
      return true;
    } catch (e) {
      ports.logError('assignImport', e, { programId });
      // Per-row errors stand on their own; the top-level message with them is just
      // "Validation failed", which says nothing the list doesn't (#1402).
      const rows = rowErrorsFrom(ports.readApiError(e));
      dispatch({ type: 'set', patch: { assignErrors: rows } });
      if (!rows) dispatch({ type: 'requestFailed', message: messageOf(e, 'Grouping your workouts failed') });
      return false;
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  // The lifter's answer to the suggestions question (#1174). Nothing is sent before a yes. The
  // grouping is already on screen and complete, so nothing waits on this request.
  async function answerSuggestions(yes: boolean) {
    dispatch({ type: 'set', patch: { suggestFocus: false } });
    if (!yes) {
      dispatch({ type: 'set', patch: { suggestState: { phase: 'declined' } } });
      return;
    }
    if (!programId || !file) return;
    const notes = state.suggestNotes;
    const request = reviewRequest(ctx, file);
    const cacheKey = `${JSON.stringify(request.opts ?? {})}|${notes ? 'notes' : 'no-notes'}`;
    const cached = refs.suggestCache.current.get(cacheKey);
    if (cached) {
      dispatch({ type: 'set', patch: { suggestState: { phase: 'done', notes, result: cached } } });
      return;
    }
    refs.suggestAbort.current?.abort();
    const controller = ports.newAbortController();
    refs.suggestAbort.current = controller;
    dispatch({ type: 'set', patch: { suggestState: { phase: 'pending', notes } } });
    try {
      const result = await client.suggestImport(
        programId,
        request.file,
        { ...request.opts, today: ports.today(), notes },
        controller.signal,
      );
      // Left the step, or a fresh grouping replaced the one this was about.
      if (controller.signal.aborted) return;
      if (result.status === 'ready') refs.suggestCache.current.set(cacheKey, result);
      dispatch({ type: 'set', patch: { suggestState: { phase: 'done', notes, result } } });
    } catch (e) {
      if (controller.signal.aborted) return;
      ports.logError('suggestImport', e, { programId });
      dispatch({ type: 'set', patch: { suggestState: { phase: 'done', notes, result: null } } });
    } finally {
      if (refs.suggestAbort.current === controller) refs.suggestAbort.current = null;
    }
  }

  // Review → Assign. The draft is kept while the Review request is unchanged; otherwise its rows
  // may have changed, so it's discarded for a fresh grouping.
  async function enterAssign() {
    if (!file) return;
    const key = JSON.stringify(reviewRequest(ctx, file).opts ?? {});
    if (state.assignRes && state.assignKey === key) {
      dispatch({ type: 'set', patch: { assignNotice: null } });
      dispatch({ type: 'stepSet', step: ImportStep.ASSIGN });
      return;
    }
    await loadAssign(
      state.assignDraft?.edited
        ? 'You changed rows at Review, so your changes here were discarded. This is a fresh grouping.'
        : null,
    );
  }

  // The server rejected the breakdown (its rows no longer match it, or the run it continues can't
  // continue), so Assign starts again. The wizard goes back first, so a failed reload's error
  // shows on Assign, not on an emptied Preview. The refused grouping is dropped first, so it can't
  // be sent again or come back from the cache.
  async function onBreakdownRefused(op: 'dryRunImport' | 'commitImport', refused: { code: string; notice: string }) {
    // Only the code: the server's message names the lifter's dates.
    ports.logError(op, new Error(refused.code), { programId, destination: model.destination });
    resets.clearAssign();
    dispatch({ type: 'breakdownRefused' });
    await loadAssign(refused.notice);
  }

  // What the lifter confirmed replacing changed before the dry run or commit (#1182). Assign keeps
  // their grouping, shows the new counts and asks them to confirm again.
  function onCountsChanged(op: 'dryRunImport' | 'commitImport', counts: ImportOverwriteCounts) {
    ports.logError(op, new Error(OVERWRITE_COUNTS_CHANGED), { programId, destination: model.destination });
    dispatch({ type: 'countsChanged', counts, notice: COUNTS_NOTICE });
  }

  return { saveLiftProgression, loadAssign, answerSuggestions, enterAssign, onBreakdownRefused, onCountsChanged };
}

export type ImportAssignActions = ReturnType<typeof createAssignActions>;

/** The Preview and Done steps' handlers: the dry run, the commit and its undo. */
export function createCommitActions<F>(ctx: ImportWizardContext<F>, assign: ImportAssignActions) {
  const { state, dispatch, refs, model, ports } = ctx;
  const { client } = ports;
  const { programId, file, plannedCommit } = state;
  const { destination } = model;

  // A dry run or commit rejected a lift this list says exists, so it was deleted elsewhere
  // (#1124). Replaces the list outright: no create can be in flight here, because Next waits for
  // them and Commit comes after Next. A row holding a dropped lift's id goes back to the lift's
  // name, which it shows and can create again.
  async function refreshCustomLiftsAfterRejection() {
    try {
      const latest = await client.fetchCustomLifts();
      const latestIds = new Set(latest.map((lift) => lift.id));
      const droppedNames = new Map(
        state.customLifts.filter((lift) => !latestIds.has(lift.id)).map((lift) => [lift.id, lift.name]),
      );
      dispatch({ type: 'customLiftsReplaced', latest, droppedNames });
    } catch (e) {
      ports.logError('fetchCustomLifts', e, { programId });
    }
  }

  // Asks the server what this commit would do, so the Preview tiles report the result of the
  // lifter's excludes, remaps and edits rather than the file as uploaded (#1123).
  async function enterPreview() {
    if (!programId || !file || !destination) return;
    const request = reviewRequest(ctx, file);
    // The lifter's day bounds a lift record's date, with Assign or without it (#1427).
    const opts: ImportRequestOpts | undefined =
      model.assignActive && state.assignRes && state.assignDraft
        ? { ...request.opts, breakdown: buildBreakdown(state.assignDraft, state.assignRes), today: ports.today() }
        : destination === 'lift-records'
          ? { ...request.opts, today: ports.today() }
          : request.opts;
    const startGeneration = refs.previewGeneration.current;
    dispatch({ type: 'set', patch: { commitErrors: null } });
    dispatch({ type: 'requestStarted', clearError: true });
    try {
      const result = await client.dryRunImport(programId, request.file, destination, opts);
      if (refs.previewGeneration.current !== startGeneration) return; // preview discarded mid-request
      // The spellings still ticked go on the commit alone: the dry run, Assign and suggestions
      // don't read them, and they key the Assign draft and suggestions cache on these options.
      const remembered = [...model.rememberableLifts].filter(([spelling]) => !state.forgottenLifts.has(spelling));
      const commitOpts: ImportRequestOpts | undefined =
        remembered.length > 0 ? { ...opts, rememberLifts: Object.fromEntries(remembered) } : opts;
      dispatch({
        type: 'set',
        patch: {
          plannedCommit: result.ok
            ? { file: request.file, ...(commitOpts !== undefined && { opts: commitOpts }), counts: result.data }
            : null,
          ...(result.ok ? {} : { commitErrors: withoutOk(result) }),
        },
      });
      dispatch({ type: 'stepSet', step: ImportStep.PREVIEW });
      if (!result.ok && result.errorCodes.includes('unrecognized-lift')) {
        await refreshCustomLiftsAfterRejection();
      }
    } catch (e) {
      const api = ports.readApiError(e);
      const changed = changedCounts(api);
      if (changed) {
        assign.onCountsChanged('dryRunImport', changed);
        return;
      }
      const refused = regroupFor(api);
      if (refused) {
        await assign.onBreakdownRefused('dryRunImport', refused);
        return;
      }
      ports.logError('dryRunImport', e, { programId, destination });
      dispatch({ type: 'requestFailed', message: messageOf(e, 'Preview failed') });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  async function handleCommit() {
    if (!programId || !destination || !plannedCommit) return;
    dispatch({ type: 'set', patch: { commitErrors: null } });
    dispatch({ type: 'requestStarted', clearError: false });
    try {
      const result = await client.commitImport(programId, plannedCommit.file, destination, plannedCommit.opts);
      if (result.ok) {
        dispatch({ type: 'committed', result: result.data });
      } else {
        dispatch({ type: 'set', patch: { commitErrors: withoutOk(result) } });
        if (result.errorCodes.includes('unrecognized-lift')) {
          await refreshCustomLiftsAfterRejection();
        }
      }
    } catch (e) {
      const api = ports.readApiError(e);
      const changed = changedCounts(api);
      if (changed) {
        assign.onCountsChanged('commitImport', changed);
        return;
      }
      const refused = regroupFor(api);
      if (refused) {
        await assign.onBreakdownRefused('commitImport', refused);
        return;
      }
      ports.logError('commitImport', e, { programId, destination });
      dispatch({
        type: 'set',
        patch: {
          commitErrors: importErrorList([{ row: 0, code: 'unexpected-error', message: messageOf(e, 'Import failed') }]),
        },
      });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  async function handleUndo() {
    const { batchId } = state;
    if (!programId || !batchId || state.undoResult !== null) return;
    dispatch({ type: 'requestStarted', clearError: false });
    try {
      const result = await client.undoImport(programId, batchId, ports.today());
      dispatch({ type: 'set', patch: { undoResult: result } });
    } catch (e) {
      ports.logError('undoImport', e, { programId, batchId });
      dispatch({ type: 'requestFailed', message: messageOf(e, 'Undo failed') });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  return { enterPreview, handleCommit, handleUndo };
}

/**
 * Reading what replacing would remove (#1182): all and imported history once Replace is picked,
 * and a range as the lifter sets it. A read the lifter has since moved on from is dropped.
 */
export function createOverwriteReads<F>(
  programId: string,
  { dispatch, refs, ports }: Pick<ImportWizardContext<F>, 'dispatch' | 'refs' | 'ports'>,
) {
  function loadScopeCounts() {
    const generation = ++refs.scopesGeneration.current;
    dispatch({ type: 'set', patch: { scopesRead: 'reading' } });
    void (async () => {
      try {
        const scopes = await ports.client.fetchOverwriteCounts(programId);
        if (refs.scopesGeneration.current !== generation) return;
        dispatch({ type: 'scopeCountsRead', scopes });
      } catch (e) {
        if (refs.scopesGeneration.current !== generation) return;
        ports.logError('fetchOverwriteCounts', e, { programId });
        dispatch({ type: 'set', patch: { scopesRead: 'failed' } });
      }
    })();
  }
  // A range read's state belongs to the days it read, so a failure isn't shown for days entered since.
  function loadRangeCounts(from: string, to: string) {
    const key = `${from}|${to}`;
    refs.rangeKey.current = key;
    dispatch({ type: 'set', patch: { rangeRead: { key, read: 'reading' } } });
    void (async () => {
      try {
        const range = await ports.client.fetchOverwriteRangeCounts(programId, from, to);
        if (refs.rangeKey.current !== key) return;
        dispatch({ type: 'rangeCountsRead', from, to, range });
      } catch (e) {
        if (refs.rangeKey.current !== key) return;
        ports.logError('fetchOverwriteRangeCounts', e, { programId });
        dispatch({ type: 'set', patch: { rangeRead: { key, read: 'failed' } } });
      }
    })();
  }
  return { loadScopeCounts, loadRangeCounts };
}

/**
 * Every step handler, built from one render's context. The overwrite reads aren't here: a React
 * effect calls them, so each app keeps them stable across renders with
 * {@link createOverwriteReads}, keyed on the program.
 */
export function createImportWizardHandlers<F>(ctx: ImportWizardContext<F>) {
  const resets = createImportWizardResets(ctx.dispatch, ctx.refs);
  const assign = createAssignActions(ctx, resets);
  return {
    resets,
    assign,
    source: createSourceActions(ctx, resets),
    review: createReviewActions(ctx),
    commit: createCommitActions(ctx, assign),
  };
}

export type ImportWizardHandlers = ReturnType<typeof createImportWizardHandlers>;
