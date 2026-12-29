import { convertWeight, displayWeight, formatWeight, roundToDisplay } from '@lifting-logbook/core';
import type { LiftRecordResponse, MacrocycleSummaryResponse, UpdateLiftRecordRequest, WeightUnit } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { loggedTotalLoad } from './bodyweightLoad';
import { writeFailureMessage } from './writeFailure';

/**
 * The rules of Lift History's set edit (#1995) and delete (#2158), moved from the web's
 * EditSetForm so the mobile History tab edits a set as the web does (#3267).
 */

/** The API's longest set note (`MAX_NOTES_LENGTH` in apps/api/src/programs/lift-record.limits.ts). */
export const MAX_SET_NOTES_LENGTH = 500;

/** Refusals whose own message tells the lifter what happened and what to do (#1995). */
const OWN_MESSAGE_CODES: ReadonlySet<string> = new Set(['macrocycle-read-only', 'macrocycle-moved']);

/**
 * The id of each macrocycle whose sets can be edited from Lift History, by number. An imported
 * macrocycle can't be changed (ADR-042), so it isn't here.
 */
export function editableMacrocycles(macrocycles: readonly MacrocycleSummaryResponse[]): ReadonlyMap<number, string> {
  return new Map(macrocycles.filter((m) => m.origin !== 'imported').map((m) => [m.macrocycleNum, m.id]));
}

/**
 * The macrocycle id a set's edit names, or undefined when Lift History offers no Edit for it: a
 * non-cycle set is edited on its own workout's page, and a set in an imported macrocycle can't be.
 */
export function editMacrocycleId(
  record: Pick<LiftRecordResponse, 'program' | 'macrocycleNum'>,
  editable: ReadonlyMap<number, string>,
): string | undefined {
  return record.program === NON_CYCLE_PROGRAM ? undefined : editable.get(record.macrocycleNum);
}

type EditableSet = Pick<LiftRecordResponse, 'weight' | 'reps' | 'complex' | 'stages' | 'loggedBodyWeight'>;

/**
 * True when the set's weight is shown but can't be changed: a complex round is one weight for
 * every lift, and a set's stages are weighed against it, so changing it alone would split the
 * round or be refused.
 */
export function setWeightLocked(record: Pick<LiftRecordResponse, 'complex' | 'stages'>): boolean {
  return Boolean(record.complex) || (record.stages?.length ?? 0) > 0;
}

/** Why a locked weight can't be changed, or null when it can. */
export function lockedWeightHint(record: Pick<LiftRecordResponse, 'complex' | 'stages'>): string | null {
  if (!setWeightLocked(record)) return null;
  return record.complex
    ? 'A complex round has one weight for every lift, so its weight can’t be changed here.'
    : 'This set’s stages are weighed against its weight, so its weight can’t be changed here.';
}

/**
 * The weight the form starts with, in the lifter's unit. A bodyweight lift's set the logger stored
 * as added load is edited as its total, body weight included, as Lift History shows it (#2976).
 */
export function editSetStartingWeight(record: EditableSet, unit: WeightUnit): string {
  return String(displayWeight(loggedTotalLoad(record), 'lbs', unit));
}

/** The weight field's label: a bodyweight lift's set is edited as its total. */
export function editSetWeightLabel(record: Pick<LiftRecordResponse, 'loggedBodyWeight'>, unit: WeightUnit): string {
  return record.loggedBodyWeight !== undefined ? `Total weight (${unit})` : `Weight (${unit})`;
}

/** The note under a bodyweight lift's weight, naming the body weight it includes, or null. */
export function bodyWeightIncludedHint(record: Pick<LiftRecordResponse, 'loggedBodyWeight'>, unit: WeightUnit): string | null {
  return record.loggedBodyWeight !== undefined
    ? `Includes the ${formatWeight(record.loggedBodyWeight, 'lbs', unit)} body weight this set was logged with.`
    : null;
}

/** The set as a delete question names it: the weight and reps tell apart two sets of one lift on one day. */
export function editSetName(liftName: string, record: EditableSet & Pick<LiftRecordResponse, 'date'>, unit: WeightUnit): string {
  return `${liftName} set of ${record.date} (${editSetStartingWeight(record, unit)} ${unit} × ${record.reps})`;
}

export type EditSetOutcome =
  | { ok: true; changes: UpdateLiftRecordRequest }
  | { ok: false; field: 'weight' | 'reps'; message: string };

/**
 * Checks what was typed and works out the changes to send. The weight is typed in the lifter's
 * unit and stored in lbs; it is sent only when changed, so a set shown in kg isn't rewritten by a
 * rounded round trip. A bodyweight lift's total is saved as the load added to the body weight.
 */
export function editSetChanges(
  record: EditableSet,
  typed: { weight: string; reps: string; notes: string },
  unit: WeightUnit,
): EditSetOutcome {
  const typedWeight = Number(typed.weight);
  const typedReps = Number(typed.reps);
  if (typed.weight.trim() === '' || !Number.isFinite(typedWeight) || typedWeight < 0) {
    return { ok: false, field: 'weight', message: 'Enter a weight of 0 or more.' };
  }
  if (typed.reps.trim() === '' || !Number.isInteger(typedReps) || typedReps < 1) {
    return { ok: false, field: 'reps', message: 'Enter reps as a whole number of 1 or more.' };
  }
  const weightChanged = !setWeightLocked(record) && typed.weight.trim() !== editSetStartingWeight(record, unit);
  const typedLbs = convertWeight(typedWeight, unit, 'lbs');
  const bodyWeight = record.loggedBodyWeight;
  // Rounded, so a kg total at exactly the body weight isn't read as a hair under it.
  const addedLbs = bodyWeight === undefined ? typedLbs : roundToDisplay(typedLbs - bodyWeight);
  if (weightChanged && bodyWeight !== undefined && addedLbs < 0) {
    return {
      ok: false,
      field: 'weight',
      message: `Enter the total weight, at least the ${formatWeight(bodyWeight, 'lbs', unit)} body weight this set was logged with.`,
    };
  }
  return { ok: true, changes: { ...(weightChanged && { weight: addedLbs }), reps: typedReps, notes: typed.notes } };
}

/** An API refusal's own message, read by shape so this module needs no API client. */
function refusal(err: unknown): { status?: unknown; code?: unknown; message: string } | null {
  if (typeof err !== 'object' || err === null) return null;
  const { message } = err as { message?: unknown };
  return typeof message === 'string' && message !== '' ? (err as { status?: unknown; code?: unknown; message: string }) : null;
}

/** The message for a refused save: the API's own words where they tell the lifter what to fix. */
export function saveSetFailureMessage(err: unknown): string {
  const r = refusal(err);
  // A 400 says what's wrong with the set, such as a weight over the API's ceiling.
  if (r && typeof r.code === 'string' && OWN_MESSAGE_CODES.has(r.code)) return r.message;
  if (r && r.status === 400) return r.message;
  return writeFailureMessage(err, 'Saving the set failed. Try again in a moment.');
}

/** The message for a refused delete (#2158), such as a set in imported history. */
export function deleteSetFailureMessage(err: unknown): string {
  const r = refusal(err);
  if (r && typeof r.code === 'string' && OWN_MESSAGE_CODES.has(r.code)) return r.message;
  return writeFailureMessage(err, 'Deleting the set failed. Try again in a moment.');
}
