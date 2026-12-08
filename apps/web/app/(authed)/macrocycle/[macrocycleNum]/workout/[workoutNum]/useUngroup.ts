import { useState } from 'react';
import { groupTitle, labelledSets, type DayState, type LoggedSet, type LoggerGroup } from '@lifting-logbook/view-models';
import { deleteProgramDayGroup, updateLiftRecord, upsertLiftOverride } from '@/lib/client-api';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import type { UngroupScope } from './SupersetCard';
import type { DraftWorkout } from './workoutDraftStorage';

/**
 * **Ungroup** (#1744). A pairing made for this workout leaves the day's edits; a program-day group
 * is ungrouped for this workout (the `ungroup` lift override) or for every Day *N* (deleted). Either
 * way, the workout's logged sets that carry the group's label lose it, so a reload doesn't group
 * them again from it. `onDone` is told what to announce; `refresh` reloads the page with a change
 * the API made.
 */
export function useUngroup({
  workout,
  unpair,
  edited,
  refresh,
  onDone,
}: {
  workout: DraftWorkout;
  unpair: (label: string) => void;
  edited: (key: string, record: LoggedSet) => void;
  refresh: () => void;
  onDone: (group: LoggerGroup, message: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ label: string; message: string } | null>(null);

  async function ungroup(group: LoggerGroup, scope: UngroupScope, state: DayState) {
    const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
    const title = groupTitle(group);
    setBusy(group.label);
    setError(null);
    let op = 'updateLiftRecord';
    try {
      if (group.source === 'day' && group.dayGroupId !== undefined) {
        if (scope === 'every') {
          op = 'deleteProgramDayGroup';
          await deleteProgramDayGroup(program, group.dayGroupId);
        } else {
          op = 'upsertLiftOverride';
          const body = { action: 'ungroup' as const, lift: group.dayGroupId };
          await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
            upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
          );
        }
      }
      op = 'updateLiftRecord';
      for (const { key, set } of labelledSets(group, state)) {
        const record = await updateLiftRecord(program, set.id, { setGroup: null }, macrocycleId);
        // The response leaves out a cleared `setGroup`, so the stored set's label is dropped here.
        const cleared: LoggedSet = { ...set, ...record };
        delete cleared.setGroup;
        edited(key, cleared);
      }
      if (group.source === 'workout') unpair(group.label);
      else refresh();
      onDone(
        group,
        group.source === 'day' && scope === 'every' ? `Ungrouped ${title} for every workout on this day.` : `Ungrouped ${title}.`,
      );
    } catch (err) {
      logClientError(op, err, { program, macrocycleNum, workoutNum, group: group.label, scope });
      if (followMovedMacrocycle(err)) return;
      setError({ label: group.label, message: writeFailureMessage(err, `Couldn’t ungroup ${title}. Try again.`) });
    } finally {
      setBusy(null);
    }
  }

  return {
    ungroup,
    /** Whether the group labelled `label` is being ungrouped. */
    isBusy: (label: string) => busy === label,
    /** Why the last ungroup of the group labelled `label` failed, if it did. */
    errorFor: (label: string) => (error?.label === label ? error.message : null),
  };
}
