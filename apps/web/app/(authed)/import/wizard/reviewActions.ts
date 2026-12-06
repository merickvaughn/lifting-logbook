import type {
  CustomLiftResponse,
  ImportGoalSpellingCollision,
  ImportSpellingCollision,
  LiftClassification,
} from '@lifting-logbook/types';
import { naturalKeyOf } from '@lifting-logbook/view-models/import';
import { createCustomLift, fetchCustomLifts, previewImport } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import type { WizardContext } from './types';

/**
 * Review's handlers that reach the server: creating a lift for an ambiguous row (#911), and
 * keeping a spelling-collision row as a custom lift (#1135, #1169).
 */
export function createReviewActions(ctx: WizardContext) {
  const { state, dispatch, refs, model } = ctx;
  const { programId, file, excludedKeys } = state;
  const deltas = model.previewBody?.deltas ?? [];

  // Re-reads the list after a 409, returning what the server sent. Ungated by previewGeneration,
  // like the create-success branch: a freshly refetched list is server truth, whatever became of
  // this preview (#911 review, fifth pass). The reducer merges it with lifts this session created
  // that the refetch may have raced (#921).
  async function refetchCustomLifts(): Promise<CustomLiftResponse[]> {
    const fetched = await fetchCustomLifts();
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
      const result = await createCustomLift({ name, classification });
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
          logClientError('fetchCustomLifts', fetchErr, { programId, rowIndex });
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
      logClientError('createCustomLift', e, { programId, rowIndex });
      if (refs.previewGeneration.current !== startGeneration) return; // preview discarded mid-request
      dispatch({ type: 'createDraftFailed', rowIndex, error: e instanceof Error ? e.message : 'Failed to create lift' });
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
    dispatch({ type: 'set', patch: { busy: true } });
    try {
      const result = await createCustomLift({ name, classification });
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
        logClientError('fetchCustomLifts', e, { programId, source: 'spelling-collision' });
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
      logClientError('createCustomLift', e, { programId, source: 'spelling-collision' });
      return 'Could not create the lift. Try again.';
    } finally {
      dispatch({ type: 'set', patch: { busy: false } });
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
      const res = await previewImport(programId, file, 'strength-goals', {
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
      logClientError('previewImport', e, { programId, source: 'spelling-collision' });
      return 'Could not update the preview. Try again.';
    }
  }

  return { handleCreateLift, handleKeepAsCustom, keepMaxRow, keepGoalRow };
}
