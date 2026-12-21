import { useState } from 'react';
import { initialSetEntry, type LoggedSet, type StageEntries, type WorkingSetData } from '@lifting-logbook/view-models';
import { buildDraftKey, clearDraft, readDraft, readStagesDraft, writeDraft, writeStagesDraft } from './workoutDraftStorage';

/** Where a set's draft is kept: the set's place in the workout. */
interface SetDraftPlace {
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
  lift: string;
  occurrence: number | undefined;
  setNum: number;
}

/**
 * A working set's weight, reps and notes inputs, kept as a draft on the device while typed, and
 * following a re-plan where the lifter hasn't typed over it (#1153, #1211).
 *
 * Drafts only ever apply to the fresh "Log" form — never a read-only workout, and never an
 * edit-in-progress (the edited set resets on reload, so a drafted edit has no restoration path).
 * Gating on `isReadOnly` matters even though it implies `loggedRecord` in practice (page.tsx only
 * sets it once every set is logged): the row doesn't itself enforce that invariant, and this hook
 * runs before the row's read-only return, so without the guard an isReadOnly + unlogged row would
 * still read a stray draft into unused state.
 */
export function useSetEntry({
  place,
  set,
  plannedWeight,
  loggedRecord,
  isReadOnly,
}: {
  place: SetDraftPlace;
  set: Pick<WorkingSetData, 'reps' | 'blank' | 'prefillReps'>;
  /** The lbs weight the set is offered at now. */
  plannedWeight: number;
  loggedRecord: LoggedSet | undefined;
  isReadOnly: boolean;
}) {
  const { program, macrocycleNum, macrocycleId, workoutNum, lift, occurrence, setNum } = place;
  // Workout 0 is a non-cycle workout not started yet (#1745): every new one would share its drafts.
  const shouldDraft = !loggedRecord && !isReadOnly && workoutNum !== 0;
  const draftKey = buildDraftKey(program, macrocycleNum, workoutNum, lift, setNum, occurrence, macrocycleId);
  // The number-keyed draft from before the page had an id, moved on first read (#1198).
  const legacyDraftKey = macrocycleId ? buildDraftKey(program, macrocycleNum, workoutNum, lift, setNum, occurrence) : undefined;

  // Read once, on mount.
  const [initial] = useState(() =>
    initialSetEntry(shouldDraft ? readDraft(draftKey, legacyDraftKey) : null, loggedRecord, set, plannedWeight),
  );
  const [weightTyped, setWeightTyped] = useState(initial.weightTyped);
  const [weight, setWeight] = useState(initial.weight);
  const [repsTyped, setRepsTyped] = useState(initial.repsTyped);
  const [reps, setReps] = useState(initial.reps);
  const [notes, setNotes] = useState(initial.notes);
  // Adjusted during render, React's pattern for state derived from a changed prop, so the input
  // never shows the old plan for a frame.
  const planned = set.blank ? '' : String(plannedWeight);
  const [lastPlanned, setLastPlanned] = useState(planned);
  if (lastPlanned !== planned) {
    setLastPlanned(planned);
    if (!weightTyped && !loggedRecord) setWeight(planned);
  }
  const plannedReps = set.blank ? '' : String(set.reps);
  const [lastPlannedReps, setLastPlannedReps] = useState(plannedReps);
  if (lastPlannedReps !== plannedReps) {
    setLastPlannedReps(plannedReps);
    if (!repsTyped && !loggedRecord) setReps(plannedReps);
  }

  return {
    weight,
    reps,
    notes,
    changeWeight(value: string) {
      setWeight(value);
      setWeightTyped(true);
      if (shouldDraft) writeDraft(draftKey, { weight: value, reps, notes, weightTyped: true, repsTyped });
    },
    changeReps(value: string) {
      setReps(value);
      setRepsTyped(true);
      if (shouldDraft) writeDraft(draftKey, { weight, reps: value, notes, weightTyped, repsTyped: true });
    },
    changeNotes(value: string) {
      setNotes(value);
      if (shouldDraft) writeDraft(draftKey, { weight, reps, notes: value, weightTyped, repsTyped });
    },
    /** Fills the inputs from the logged set: an edit cancelled before left what was typed in them. */
    startFrom(record: LoggedSet) {
      setWeight(String(record.weight));
      setReps(String(record.reps));
      setNotes(record.notes ?? '');
    },
    /**
     * Fills the inputs from the plan, as a fresh Log form: the set was deleted, and a reload offers
     * it this way too, so what was logged isn't mistaken for the plan (#2502).
     */
    resetToPlan() {
      const fresh = initialSetEntry(null, undefined, set, plannedWeight);
      setWeight(fresh.weight);
      setWeightTyped(false);
      setReps(fresh.reps);
      setRepsTyped(false);
      setNotes(fresh.notes);
    },
    /** The stages typed before the page was left (#2293), or null. */
    savedStages: () => (shouldDraft ? readStagesDraft(draftKey, legacyDraftKey) : null),
    saveStages(stages: StageEntries) {
      if (shouldDraft) writeStagesDraft(draftKey, stages);
    },
    /** Drops the set's draft once it's logged. */
    clearDraft() {
      clearDraft(draftKey);
    },
  };
}
