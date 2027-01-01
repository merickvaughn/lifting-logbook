import { importErrorList } from '@lifting-logbook/core';
import { buildBreakdown } from './assignDraft';
import { ImportStep } from './importSteps';
import { alreadyGoneUndo, isUndoAlreadyGone } from './importUndo';
import type { ImportAssignActions } from './importWizardAssign';
import { changedCounts, regroupFor, withoutOk } from './importWizardErrors';
import { type ImportRequestOpts, type ImportWizardContext, messageOf } from './importWizardPorts';
import { reviewRequest } from './importWizardRequest';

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
    const startGeneration = refs.previewGeneration.current;
    dispatch({ type: 'set', patch: { commitErrors: null } });
    dispatch({ type: 'requestStarted', clearError: true });
    try {
      // Inside the try: a port that writes the rebuilt file can fail (the phone's cache), and that
      // failure belongs on screen like a failed request, not in an unhandled rejection.
      const request = reviewRequest(ctx, file);
      // The lifter's day bounds a lift record's date, with Assign or without it (#1427).
      const opts: ImportRequestOpts | undefined =
        model.assignActive && state.assignRes && state.assignDraft
          ? { ...request.opts, breakdown: buildBreakdown(state.assignDraft, state.assignRes), today: ports.today() }
          : destination === 'lift-records'
            ? { ...request.opts, today: ports.today() }
            : request.opts;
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
      // Gone already, undone elsewhere or reset: nothing is left to undo, so Done says that in
      // place of Undo rather than "HTTP 404" (#3460).
      if (isUndoAlreadyGone(e)) {
        dispatch({ type: 'set', patch: { undoResult: alreadyGoneUndo(batchId) } });
        return;
      }
      ports.logError('undoImport', e, { programId, batchId });
      dispatch({ type: 'requestFailed', message: messageOf(e, 'Undo failed') });
    } finally {
      dispatch({ type: 'requestEnded' });
    }
  }

  return { enterPreview, handleCommit, handleUndo };
}
