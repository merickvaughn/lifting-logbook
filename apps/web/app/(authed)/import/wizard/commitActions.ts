import type { CommitImportOpts } from '@lifting-logbook/api-client';
import { importErrorList } from '@lifting-logbook/core';
import { ImportStep, buildBreakdown } from '@lifting-logbook/view-models/import';
import { commitImport, dryRunImport, fetchCustomLifts, undoImport } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import type { AssignActions } from './assignActions';
import { reviewRequest } from './commitRequest';
import { changedCounts, errorListOf, regroupFor } from './importErrors';
import type { WizardContext } from './types';

/** The Preview and Done steps' handlers: the dry run, the commit and its undo. */
export function createCommitActions(ctx: WizardContext, assign: AssignActions) {
  const { state, dispatch, refs, model } = ctx;
  const { programId, file, plannedCommit } = state;
  const { destination } = model;

  // A dry run or commit rejected a lift this list says exists, so it was deleted elsewhere
  // (#1124). Replaces the list outright: no create can be in flight here, because Next waits for
  // them and Commit comes after Next. A row holding a dropped lift's id goes back to the lift's
  // name, which it shows and can create again.
  async function refreshCustomLiftsAfterRejection() {
    try {
      const latest = await fetchCustomLifts();
      const latestIds = new Set(latest.map((lift) => lift.id));
      const droppedNames = new Map(
        state.customLifts.filter((lift) => !latestIds.has(lift.id)).map((lift) => [lift.id, lift.name]),
      );
      dispatch({ type: 'customLiftsReplaced', latest, droppedNames });
    } catch (e) {
      logClientError('fetchCustomLifts', e, { programId });
    }
  }

  // Asks the server what this commit would do, so the Preview tiles report the result of the
  // lifter's excludes, remaps and edits rather than the file as uploaded (#1123).
  async function enterPreview() {
    if (!programId || !file || !destination) return;
    const request = reviewRequest(ctx, file);
    // The lifter's day bounds a lift record's date, with Assign or without it (#1427).
    const opts: CommitImportOpts | undefined =
      model.assignActive && state.assignRes && state.assignDraft
        ? { ...request.opts, breakdown: buildBreakdown(state.assignDraft, state.assignRes), today: localToday() }
        : destination === 'lift-records'
          ? { ...request.opts, today: localToday() }
          : request.opts;
    const startGeneration = refs.previewGeneration.current;
    dispatch({ type: 'set', patch: { commitErrors: null } });
    dispatch({ type: 'requestStarted', clearError: true });
    try {
      const result = await dryRunImport(programId, request.file, destination, opts);
      if (refs.previewGeneration.current !== startGeneration) return; // preview discarded mid-request
      // The spellings still ticked go on the commit alone: the dry run, Assign and suggestions
      // don't read them, and they key the Assign draft and suggestions cache on these options.
      const remembered = [...model.rememberableLifts].filter(([spelling]) => !state.forgottenLifts.has(spelling));
      const commitOpts: CommitImportOpts | undefined =
        remembered.length > 0 ? { ...opts, rememberLifts: Object.fromEntries(remembered) } : opts;
      dispatch({
        type: 'set',
        patch: {
          plannedCommit: result.ok ? { file: request.file, opts: commitOpts, counts: result.data } : null,
          ...(result.ok ? {} : { commitErrors: errorListOf(result) }),
        },
      });
      dispatch({ type: 'stepSet', step: ImportStep.PREVIEW });
      if (!result.ok && result.errorCodes.includes('unrecognized-lift')) {
        await refreshCustomLiftsAfterRejection();
      }
    } catch (e) {
      const changed = changedCounts(e);
      if (changed) {
        assign.onCountsChanged('dryRunImport', changed);
        return;
      }
      const refused = regroupFor(e);
      if (refused) {
        await assign.onBreakdownRefused('dryRunImport', refused);
        return;
      }
      logClientError('dryRunImport', e, { programId, destination });
      dispatch({ type: 'requestFailed', message: e instanceof Error ? e.message : 'Preview failed' });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  async function handleCommit() {
    if (!programId || !destination || !plannedCommit) return;
    dispatch({ type: 'set', patch: { commitErrors: null } });
    dispatch({ type: 'requestStarted', clearError: false });
    try {
      const result = await commitImport(programId, plannedCommit.file, destination, plannedCommit.opts);
      if (result.ok) {
        dispatch({ type: 'committed', result: result.data });
      } else {
        dispatch({ type: 'set', patch: { commitErrors: errorListOf(result) } });
        if (result.errorCodes.includes('unrecognized-lift')) {
          await refreshCustomLiftsAfterRejection();
        }
      }
    } catch (e) {
      const changed = changedCounts(e);
      if (changed) {
        assign.onCountsChanged('commitImport', changed);
        return;
      }
      const refused = regroupFor(e);
      if (refused) {
        await assign.onBreakdownRefused('commitImport', refused);
        return;
      }
      logClientError('commitImport', e, { programId, destination });
      dispatch({
        type: 'set',
        patch: {
          commitErrors: importErrorList([
            { row: 0, code: 'unexpected-error', message: e instanceof Error ? e.message : 'Import failed' },
          ]),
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
      const result = await undoImport(programId, batchId, localToday());
      dispatch({ type: 'set', patch: { undoResult: result } });
    } catch (e) {
      logClientError('undoImport', e, { programId, batchId });
      dispatch({ type: 'requestFailed', message: e instanceof Error ? e.message : 'Undo failed' });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  return { enterPreview, handleCommit, handleUndo };
}
