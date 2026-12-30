// A non-cycle workout's sets as both apps show and number them (#1184), shared by web's
// `/non-cycle` pages and the mobile app's non-cycle workout screen (#3240).

import { formatWeight, isIsoDate } from '@lifting-logbook/core';
import type { LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import { stagesSummary } from './workoutLogger';

// Finish workout's max question and Add to your macrocycle (#3265), for the mobile screen.
export * from './nonCycleAttach';
export * from './nonCycleMaxReset';

/** A non-cycle set, as these helpers read it. */
type NonCycleSet = Pick<LiftRecordResponse, 'lift' | 'setNum' | 'weight' | 'reps' | 'complex' | 'complexRound' | 'stages'>;

/**
 * The next set number of lift `name` among the workout's single sets, by name through `listing`,
 * so sets stored under the lift's id count (#1737). A complex's sets are numbered on their own slot.
 */
export function nextNonCycleSetNum(
  records: readonly Pick<LiftRecordResponse, 'lift' | 'setNum' | 'complex'>[],
  name: string,
  listing: (lift: string) => string,
): number {
  const listed = listing(name);
  return Math.max(0, ...records.filter((r) => listing(r.lift) === listed && r.complex === undefined).map((r) => r.setNum)) + 1;
}

/**
 * A set as the set list says it: "Squat set 2: 225 lbs × 5", with the complex and round of a set
 * whose complex has no card, and any later stages. `name` is the lift's name, which `record.lift`
 * may be an id for.
 */
export function nonCycleSetLine(record: NonCycleSet, name: string, unit: WeightUnit): string {
  const load = (weight: number) => formatWeight(weight, 'lbs', unit);
  return `${name} set ${record.setNum}: ${load(record.weight)} × ${record.reps}${complexTag(record)}${stagesSummary(record, load)}`;
}

/** " (Clean Complex, round 2)" for a complex's set, else ''. */
export function complexTag(record: Pick<LiftRecordResponse, 'complex' | 'complexRound'>): string {
  return record.complex === undefined || record.complexRound === undefined ? '' : ` (${record.complex}, round ${record.complexRound})`;
}

/**
 * Whether a set is a plain one the mobile app edits: not part of a complex, superset or circuit,
 * and with no drop or rest-pause stages, which only the web's forms edit so far (#3240).
 */
export function plainNonCycleSet(record: Pick<LiftRecordResponse, 'complex' | 'setGroup' | 'setStyle' | 'stages'>): boolean {
  return record.complex === undefined && record.setGroup === undefined && record.setStyle === undefined && record.stages === undefined;
}

/**
 * Why a typed workout date can't start a workout, or null when it can: a real `YYYY-MM-DD` day no
 * later than `today`, as the web's date field allows.
 */
export function nonCycleDateError(date: string, today: string): string | null {
  const typed = date.trim();
  if (!isIsoDate(typed)) return 'Enter the date as year-month-day, like 2026-12-29.';
  if (typed > today) return 'The date can’t be later than today.';
  return null;
}
