import { useEffect, useState } from 'react';
import {
  finishedDayEdits,
  NO_DAY_EDITS,
  withAnswered,
  withDropUndone,
  withSetAdded,
  withSetDropped,
  withoutPairing,
  withPairing,
  type AddedSet,
  type DayPairing,
  type WorkoutDayEdits,
} from '@lifting-logbook/view-models';
import { buildDayEditsKey, buildZoneStartsKey, readDayEdits, writeDayEdits } from '@/lib/workoutDayEdits';
import { clearDraft, type DraftWorkout } from './workoutDraftStorage';

/**
 * The day's changes to the set list (#1579): sets added past the plan and sets dropped from it.
 * Read after mount, since the server render can't see this device's storage, and written on each
 * change.
 */
export function useDayEdits({ program, macrocycleNum, macrocycleId, workoutNum }: DraftWorkout) {
  const key = buildDayEditsKey(program, macrocycleNum, workoutNum, macrocycleId);
  const [dayEdits, setDayEdits] = useState<WorkoutDayEdits>(NO_DAY_EDITS);
  useEffect(() => {
    setDayEdits(readDayEdits(key));
  }, [key]);

  function change(update: (prev: WorkoutDayEdits) => WorkoutDayEdits) {
    setDayEdits((prev) => {
      const next = update(prev);
      writeDayEdits(key, next);
      return next;
    });
  }

  return {
    dayEdits,
    addSet(liftKey: string, set: AddedSet) {
      change((prev) => withSetAdded(prev, liftKey, set));
    },
    drop(setKey: string) {
      change((prev) => withSetDropped(prev, setKey));
    },
    undoDrop(setKey: string) {
      change((prev) => withDropUndone(prev, setKey));
    },
    /** Pairs lifts for this workout only (#1744). */
    pair(pairing: DayPairing) {
      change((prev) => withPairing(prev, pairing));
    },
    /** Takes this workout's pairing labelled `label` apart (#1744). */
    unpair(label: string) {
      change((prev) => withoutPairing(prev, label));
    },
    /** Saves what Finish workout keeps of the day's changes, or clears them. */
    finish() {
      const kept = finishedDayEdits(dayEdits);
      if (kept) writeDayEdits(key, kept);
      else clearDraft(key);
      // The day's capped zones are over once the workout is finished (#2066).
      clearDraft(buildZoneStartsKey(program, macrocycleNum, workoutNum, macrocycleId));
    },
    /**
     * Saves the sets an answered reset read, so finishing again doesn't ask about them (#1608). It
     * adds to what Finish workout saved, which has dropped today's added sets, and not to the state:
     * once Finish is clicked the logger only leaves, so nothing reads or writes the day edits from
     * it again.
     */
    rememberAnswer(readSets: readonly string[]) {
      if (readSets.length === 0) return;
      writeDayEdits(key, withAnswered(readDayEdits(key), readSets));
    },
    /**
     * Saves the sets an answered reset read while the lifter stays on the workout (#2790), in the
     * state as well, so finishing the workout later doesn't ask about them again.
     */
    answeredHere(readSets: readonly string[]) {
      if (readSets.length === 0) return;
      change((prev) => withAnswered(prev, readSets));
    },
  };
}
