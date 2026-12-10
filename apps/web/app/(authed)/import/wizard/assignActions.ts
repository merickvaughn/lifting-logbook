import type { AssignLift, ImportOverwriteCounts, LiftProgressionType } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import { ImportStep } from '@lifting-logbook/view-models/import';
import { assignImport, patchLiftMetadata, suggestImport } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { reviewRequest } from './commitRequest';
import { COUNTS_NOTICE, OVERWRITE_COUNTS_CHANGED, REGROUP_NOTICES, rowErrorsFrom } from './importErrors';
import type { WizardResets } from './resets';
import type { WizardContext } from './types';

/** The Assign step's handlers (#1256): loading the grouping, lift saves and suggestions. */
export function createAssignActions(ctx: WizardContext, resets: WizardResets) {
  const { state, dispatch, refs, model } = ctx;
  const { programId, file } = state;

  async function saveLiftProgression(lift: AssignLift, progression: LiftProgressionType) {
    dispatch({ type: 'liftSaveStarted', name: lift.name, progression });
    try {
      await patchLiftMetadata(lift.metadataLift, { progression });
      dispatch({ type: 'liftConfirmed', name: lift.name, progression });
    } catch (e) {
      // A message the api-client builds names the request path, and so the lift: the file's lift
      // names are the lifter's data (proposal Observability), so only the status is reported.
      const reported =
        e instanceof ApiClientError
          ? new ApiClientError(`Saving a lift progression failed (${e.status})`, e.status, e.code)
          : e;
      logClientError('patchLiftMetadata', reported, { step: 'import-assign' });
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
      const res = await assignImport(programId, request.file, { ...request.opts, today: localToday() });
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
      logClientError('assignImport', e, { programId });
      // Per-row errors stand on their own; the top-level message with them is just
      // "Validation failed", which says nothing the list doesn't (#1402).
      const rows = rowErrorsFrom(e);
      dispatch({ type: 'set', patch: { assignErrors: rows } });
      if (!rows) dispatch({ type: 'requestFailed', message: e instanceof Error ? e.message : 'Grouping your workouts failed' });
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
    const controller = new AbortController();
    refs.suggestAbort.current = controller;
    dispatch({ type: 'set', patch: { suggestState: { phase: 'pending', notes } } });
    try {
      const result = await suggestImport(
        programId,
        request.file,
        { ...request.opts, today: localToday(), notes },
        controller.signal,
      );
      // Left the step, or a fresh grouping replaced the one this was about.
      if (controller.signal.aborted) return;
      if (result.status === 'ready') refs.suggestCache.current.set(cacheKey, result);
      dispatch({ type: 'set', patch: { suggestState: { phase: 'done', notes, result } } });
    } catch (e) {
      if (controller.signal.aborted) return;
      logClientError('suggestImport', e, { programId });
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
    logClientError(op, new Error(refused.code), { programId, destination: model.destination });
    resets.clearAssign();
    dispatch({ type: 'breakdownRefused' });
    await loadAssign(refused.notice);
  }

  // What the lifter confirmed replacing changed before the dry run or commit (#1182). Assign keeps
  // their grouping, shows the new counts and asks them to confirm again.
  function onCountsChanged(op: 'dryRunImport' | 'commitImport', counts: ImportOverwriteCounts) {
    logClientError(op, new Error(OVERWRITE_COUNTS_CHANGED), { programId, destination: model.destination });
    dispatch({ type: 'countsChanged', counts, notice: COUNTS_NOTICE });
  }

  return { saveLiftProgression, loadAssign, answerSuggestions, enterAssign, onBreakdownRefused, onCountsChanged };
}

export type AssignActions = ReturnType<typeof createAssignActions>;
