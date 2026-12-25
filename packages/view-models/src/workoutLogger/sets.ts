import type { WeightUnit } from '@lifting-logbook/types';
import { formatWeight, liftOccurrenceKey, offeredAddedLoad } from '@lifting-logbook/core';
import { BODY_WEIGHT_ONLY, BODY_WEIGHT_UNKNOWN } from '../workoutPlan';
import type { LiftData, LoggedSet, WorkingSetData } from './types';

/**
 * A lift occurrence's identity in this workout. A program can plan one lift twice in a day, so the
 * lift's name alone would give both occurrences one key, and logging a set on one would mark the
 * other's logged too (#1027).
 */
export function occurrenceKey(lift: Pick<LiftData, 'lift' | 'occurrence'>): string {
  return liftOccurrenceKey(lift.lift, lift.occurrence);
}

/** A set's identity in this workout: its lift occurrence and set number. */
export function setKey(lift: Pick<LiftData, 'lift' | 'occurrence'>, setNum: number): string {
  return `${occurrenceKey(lift)}-${setNum}`;
}

// Plan loads and logged lift records are always stored in lbs; `unit` is the user's display
// preference. These format helpers convert for display only — the numeric value logged to the API
// is never converted (see docs/standards/training-max-precision.md).

/** A warm-up set's weight: its total load, or on a bodyweight lift `BW` or the load added to it. */
export function formatWarmUpWeight(
  totalLoad: number,
  bodyWeight: number | null,
  isBodyweightComponent: boolean,
  unit: WeightUnit,
): string {
  if (!isBodyweightComponent || bodyWeight === null) {
    return formatWeight(totalLoad, 'lbs', unit);
  }
  if (totalLoad <= bodyWeight) {
    return 'BW';
  }
  return `+${formatWeight(totalLoad - bodyWeight, 'lbs', unit)}`;
}

/**
 * A working set's weight as offered: `display` in `unit`, and `value`, the lbs number the set logs.
 * A bodyweight lift offers the load added to the body weight.
 */
export function formatWorkingWeight(
  totalLoad: number,
  bodyWeight: number | null,
  isBodyweightComponent: boolean,
  unit: WeightUnit,
): { display: string; value: number } {
  // No training max plans a total of 0: nothing is added, whatever the body weight (#2935).
  if (isBodyweightComponent && totalLoad === 0) return { display: BODY_WEIGHT_ONLY, value: 0 };
  if (!isBodyweightComponent || bodyWeight === null) {
    return { display: formatWeight(totalLoad, 'lbs', unit), value: totalLoad };
  }
  // Rounded, so a kg-entered body weight's float noise doesn't surface raw in the pre-filled (lbs)
  // weight input. `value` stays in lbs — never the converted display number, or logging would
  // corrupt the stored weight. Finish workout reads a planned set the same way (#1608).
  const added = offeredAddedLoad(totalLoad, bodyWeight);
  return { display: added === 0 ? BODY_WEIGHT_ONLY : `+${formatWeight(added, 'lbs', unit)}`, value: added };
}

/**
 * A logged bodyweight set as added weight, as its planned set was offered (#1628). The logger
 * stores the added load and the body weight it took off (`loggedBodyWeight`, #1613); an import
 * stores the total load, so the weigh-in on the workout's own date comes off it here. A date with
 * no weigh-in shows the total and says so, rather than borrow another date's.
 */
export function formatLoggedWeight(
  record: LoggedSet,
  bodyWeight: number | null,
  isBodyweightComponent: boolean,
  unit: WeightUnit,
): string {
  if (!isBodyweightComponent) return formatWeight(record.weight, 'lbs', unit);
  // Nothing added reads as body weight, as the planned set and the details page read it (#2935).
  const added = (load: number) => (load === 0 ? BODY_WEIGHT_ONLY : `+${formatWeight(load, 'lbs', unit)}`);
  if (record.loggedBodyWeight !== undefined) return added(record.weight);
  if (bodyWeight === null) return `${formatWeight(record.weight, 'lbs', unit)} total, ${BODY_WEIGHT_UNKNOWN}`;
  return added(offeredAddedLoad(record.weight, bodyWeight));
}

/**
 * A logged set as an answered max reset saves it (#1608): its id with the weight and reps it was
 * read at, so correcting the set after the answer has it read again.
 */
export function answeredSet(record: LoggedSet): string {
  return `${record.id}|${record.weight}|${record.reps}`;
}

/** The ids of the modifications a logged set carries; none for no set. */
export function modificationIds(record: LoggedSet | undefined): string[] {
  return (record?.modifications ?? []).map((m) => m.id);
}

/**
 * How a typed weight and reps are read: a set's own, or a drop or rest-pause set's later stage's
 * (#1741). Both take a weight of 0 or more and reps above 0; a stage's differ on purpose, as below.
 */
export interface EntryRules {
  /**
   * A blank weight reads as 0, as a set's always has (`Number('')`). A stage's blank weight is
   * missing instead: a stage is typed lighter than the one before it, so a blank one is unfinished.
   */
  blankWeightIsZero: boolean;
  /**
   * Reps must be a whole number. A stage's must, from 1, as the API and the lift-record CSV take a
   * stage's reps (`parseStages`): a stage of 0 reps isn't a stage. A set's own reps keep the rule
   * they always had, any number above 0.
   */
  wholeReps: boolean;
}

export const SET_ENTRY_RULES: EntryRules = { blankWeightIsZero: true, wholeReps: false };
export const STAGE_ENTRY_RULES: EntryRules = { blankWeightIsZero: false, wholeReps: true };

/** A typed weight a set or stage can log, by `rules`, or `null` when it isn't one. */
export function readWeight(input: string, rules: EntryRules): number | null {
  if (!rules.blankWeightIsZero && input.trim() === '') return null;
  const weight = Number(input);
  return isNaN(weight) || weight < 0 ? null : weight;
}

/** Typed reps a set or stage can log, by `rules`, or `null` when they aren't. */
export function readReps(input: string, rules: EntryRules): number | null {
  const reps = Number(input);
  if (isNaN(reps) || reps <= 0) return null;
  return rules.wholeReps && !Number.isInteger(reps) ? null : reps;
}

/** A set's typed weight and reps, or `null` when either isn't a number a set can log. */
export function parseSetEntry(weightInput: string, repsInput: string): { weight: number; reps: number } | null {
  const weight = readWeight(weightInput, SET_ENTRY_RULES);
  const reps = readReps(repsInput, SET_ENTRY_RULES);
  return weight === null || reps === null ? null : { weight, reps };
}

/** A set form's draft, as the device saved it. */
export interface SetEntryDraft {
  weight: string;
  reps: string;
  notes: string;
  /**
   * Whether the lifter typed `weight` (#1153). An untyped weight is the plan's, which an `own`
   * toggle can change, so it restores at the current plan. Absent on a draft saved before this
   * existed, which then counts as typed when it differs from the plan.
   */
  weightTyped?: boolean;
  /** Whether the lifter typed `reps`, which a `double` lift's re-plan can change (#1211); as `weightTyped`. */
  repsTyped?: boolean;
}

/** What a set's form opens with. */
export interface SetEntry {
  weight: string;
  reps: string;
  notes: string;
  /** The lifter typed the weight, so a re-plan leaves it alone (#1153). */
  weightTyped: boolean;
  /** The lifter typed the reps, so a re-plan leaves them alone (#1211). */
  repsTyped: boolean;
}

/**
 * What a set's form opens with: a draft's typed values, else the logged set's, else the plan's.
 * `plannedWeight` is the lbs weight the set is offered at (`formatWorkingWeight(...).value`).
 *
 * A toggle with its own max re-plans the set (#1153). A weight still at its plan follows the new
 * plan; one the lifter typed stays theirs. The draft says which it is, since the plan it was saved
 * under may not be the plan now; a draft from before the flag counts as typed when it differs from
 * the plan. Reps work the same way, since a `double` lift's re-plan changes them (#1211).
 */
export function initialSetEntry(
  draft: SetEntryDraft | null,
  loggedRecord: LoggedSet | undefined,
  set: Pick<WorkingSetData, 'reps' | 'blank' | 'prefillReps'>,
  plannedWeight: number,
): SetEntry {
  const weightTyped = !!draft && (draft.weightTyped ?? draft.weight !== String(plannedWeight));
  const repsTyped = !!draft && (draft.repsTyped ?? draft.reps !== String(set.reps));
  let weight: string;
  if (draft && weightTyped) weight = draft.weight;
  else if (loggedRecord) weight = String(loggedRecord.weight);
  else weight = set.blank ? '' : String(plannedWeight);
  return {
    weight,
    reps: draft && repsTyped ? draft.reps : String(loggedRecord?.reps ?? (set.blank ? '' : (set.prefillReps ?? set.reps))),
    notes: draft?.notes ?? loggedRecord?.notes ?? '',
    weightTyped,
    repsTyped,
  };
}
