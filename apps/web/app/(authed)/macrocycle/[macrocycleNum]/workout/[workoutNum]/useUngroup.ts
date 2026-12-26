import { useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { rowGroupOptOut } from '@lifting-logbook/types/values';
import { groupTitle, taggedSets, type DayState, type LoggedSet, type LoggerGroup } from '@lifting-logbook/view-models';
import { deleteProgramDayGroup, updateLiftRecord, upsertLiftOverride } from '@/lib/client-api';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { editQueued, queuedIdOf, queuedLoggedSet } from '@/lib/setOutbox';
import type { DraftWorkout } from './workoutDraftStorage';

/** What **Ungroup** of a program-day group undoes: this workout's grouping, or every Day *N*'s. */
export type UngroupScope = 'workout' | 'every';

/**
 * **Ungroup** (#1744). The workout's logged sets of the group's lifts lose their `setGroup` first,
 * whatever its letter, so a reload can't group them again from it. Then a pairing made for this
 * workout leaves the day's edits, a program-day group is ungrouped for this workout (the
 * `ungroup` lift override) or for every Day *N* (deleted; already gone counts as done), and a row
 * group is ungrouped for this workout (the `ungroup` override of `rowGroupOptOut`, #1846). A set
 * whose tag couldn't be cleared is reported, and **Ungroup** again retries it. `onDone` is told what
 * to announce; `refresh` reloads the page with a change the API made.
 */
export function useUngroup({
  workout,
  unpair,
  edited,
  refresh,
  onDone,
}: {
  workout: DraftWorkout;
  unpair: (tag: string) => void;
  edited: (key: string, record: LoggedSet) => void;
  refresh: () => void;
  onDone: (group: LoggerGroup, message: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ label: string; message: string } | null>(null);

  async function ungroup(group: LoggerGroup, scope: UngroupScope, state: DayState) {
    const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
    const title = groupTitle(group);
    const context = { program, macrocycleNum, workoutNum, group: group.tag, scope };
    setBusy(group.label);
    setError(null);
    const cleared = await Promise.allSettled(
      taggedSets(group, state).map(async ({ key, set }) => {
        // A set not sent yet loses its tag where it waits, and is sent without it (#2878).
        const queuedId = queuedIdOf(set.id);
        if (queuedId !== null) {
          const queued = editQueued(queuedId, { setGroup: null });
          if (!queued) throw new Error('This set was just saved. Ungroup again.');
          edited(key, queuedLoggedSet(queued));
          return;
        }
        const record = await updateLiftRecord(program, set.id, { setGroup: null }, macrocycleId);
        // The response leaves out a cleared `setGroup`, so the stored set's tag is dropped here.
        const next: LoggedSet = { ...set, ...record };
        delete next.setGroup;
        edited(key, next);
      }),
    );
    const failed = cleared.flatMap((result) => (result.status === 'rejected' ? [result.reason as unknown] : []));
    for (const err of failed) logClientError('updateLiftRecord', err, context);
    if (failed.some(followMovedMacrocycle)) return setBusy(null);
    let op = 'unpair';
    try {
      if (group.source === 'row') {
        // A row group is split for this workout only (#1846), by its letter.
        op = 'upsertLiftOverride';
        const body = { action: 'ungroup' as const, lift: rowGroupOptOut(group.tag) };
        await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
          upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
        );
      } else if (group.source === 'day' && group.dayGroupId !== undefined) {
        if (scope === 'every') {
          op = 'deleteProgramDayGroup';
          await deleteProgramDayGroup(program, group.dayGroupId).catch((err: unknown) => {
            if (!(err instanceof ApiClientError && err.status === 404)) throw err;
          });
        } else {
          op = 'upsertLiftOverride';
          const body = { action: 'ungroup' as const, lift: group.dayGroupId };
          await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
            upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
          );
        }
      }
      if (group.source === 'workout') unpair(group.tag);
      else refresh();
    } catch (err) {
      logClientError(op, err, context);
      if (followMovedMacrocycle(err)) return setBusy(null);
      setError({ label: group.label, message: writeFailureMessage(err, `Couldn’t ungroup ${title}. Try again.`) });
      return setBusy(null);
    }
    setBusy(null);
    if (failed.length > 0) {
      const sets = failed.length === 1 ? '1 set still shows' : `${failed.length} sets still show`;
      const message = `Ungrouped, but ${sets} ${title}. Try again.`;
      setError({ label: group.label, message });
      // The group may be gone by now, and its card with it, so the status line says it too.
      onDone(group, message);
      return;
    }
    // A planned group says how far the ungrouping reached: other workouts keep it.
    const reach = scope === 'every' ? ' for every workout on this day' : ' for this workout only';
    onDone(group, `Ungrouped ${title}${group.source === 'workout' ? '' : reach}.`);
  }

  return {
    ungroup,
    /** Whether the group labelled `label` is being ungrouped. */
    isBusy: (label: string) => busy === label,
    /** Why the last ungroup of the group labelled `label` failed, if it did. */
    errorFor: (label: string) => (error?.label === label ? error.message : null),
  };
}
