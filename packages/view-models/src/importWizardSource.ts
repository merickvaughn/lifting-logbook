import type { ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { columnOverridesKey } from './importReview';
import { ImportStep, kindsForTarget } from './importSteps';
import { alreadyGoneUndo, isUndoAlreadyGone } from './importUndo';
import { type ImportWizardContext, messageOf } from './importWizardPorts';
import type { ImportWizardResets } from './importWizardResets';
import { defaultTabChoices, previewKey, type CompletedTab, type QueuedTab } from './importWizardState';
import { suggestedLiftNames } from './liftSuggestions';

/**
 * The name a Google Sheets tab's CSV is sent under. The overview's preview of a tab is reused at
 * Review, so both build the tab's file with this name (#3285 review).
 */
export function tabFileName(tab: { name: string }): string {
  return `${tab.name}.csv`;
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
    const tabAsFile = ports.csvFile(tab.csv, tabFileName(tab));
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
      // Gone already: the tab says so and stops offering Undo, as Done's own undo does (#3460).
      if (isUndoAlreadyGone(e)) {
        dispatch({ type: 'completedTabUndone', entry, undo: alreadyGoneUndo(entry.batchId) });
        return;
      }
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
