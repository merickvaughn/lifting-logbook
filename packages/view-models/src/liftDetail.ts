import { builtInLiftFor, convertWeight, currentMaxLookup, isSameLift, lookupLift } from '@lifting-logbook/core';
import type { LiftRecordResponse, TrainingMaxHistoryEntryResponse, WeightUnit } from '@lifting-logbook/types';

import { loggedTotalLoad } from './bodyweightLoad';
import { groupPartners } from './history';
import { liftListing, type CustomLiftName } from './liftNames';

// A lift's detail page under a workout, moved from apps/web's `detail/[lift]/page.tsx` and
// `LiftHistoryFilters.tsx` so the phone shows the same (#3423).

/** What a lift's detail shows. */
export interface LiftDetail<M> {
  /** The lift's name: a custom lift's name for its id (#1807), else its listing. */
  name: string;
  /** Its current training max, by any of its spellings. */
  currentMax: M | undefined;
  /** Its training-max history, newest first. */
  maxHistory: TrainingMaxHistoryEntryResponse[];
  /** Its logged sets, newest first. */
  sets: LiftRecordResponse[];
  /** Each grouped set's other lifts, by record id, named from every lift's sets (#1746). */
  partners: Record<string, string[]>;
}

/**
 * A lift's detail from the program's maxes, max history and sets (`records` holds every lift's,
 * so a grouped set can name its partners), or `null` for a lift that isn't known: no max, no
 * history, no sets, and neither a catalog lift nor one of the lifter's live custom lifts. A
 * catalog or custom lift is known before its first set, since a focus lift links here (#1060);
 * a deleted custom lift with no history is not (#1293).
 */
export function liftDetail<M extends { lift: string; dateUpdated: Date | string }>(
  lift: string,
  {
    maxes,
    maxHistory,
    records,
    customLifts,
  }: {
    maxes: readonly M[];
    maxHistory: readonly TrainingMaxHistoryEntryResponse[];
    records: readonly LiftRecordResponse[];
    /** Deleted ones too, so a deleted lift's sets keep its name (#1293). */
    customLifts: readonly CustomLiftName[];
  },
): LiftDetail<M> | null {
  const currentMax = currentMaxLookup(maxes)(lift);
  const newestFirst = <T extends { date: string }>(rows: readonly T[]) => [...rows].sort((a, b) => b.date.localeCompare(a.date));
  const history = newestFirst(maxHistory.filter((e) => isSameLift(e.lift, lift)));
  const sets = newestFirst(records.filter((r) => isSameLift(r.lift, lift)));
  if (
    !currentMax &&
    history.length === 0 &&
    sets.length === 0 &&
    !builtInLiftFor(lift) &&
    lookupLift(
      lift,
      customLifts.filter((l) => !l.archived),
    ).custom === undefined
  ) {
    return null;
  }
  return {
    name: liftListing([lift], customLifts)(lift),
    currentMax,
    maxHistory: history,
    sets,
    partners: groupPartners(
      records,
      liftListing(
        records.map((r) => r.lift),
        customLifts,
      ),
    ),
  };
}

/** The set history's filters, as typed: blank filters nothing. */
export interface LiftSetFilters {
  /** The lightest set to show, in `unit`. */
  minWeight: string;
  /** Text the set's date must contain, such as `2026-04`. */
  dateContains: string;
}

/**
 * How many sets a filter kept, "12 of 40 sets", or null when it kept them all: a lifter counting
 * a month's sets had to count the rows by hand (#3524's usability test).
 */
export function filteredSetsLine(shown: number, total: number): string | null {
  return shown === total ? null : `${shown} of ${total} ${total === 1 ? 'set' : 'sets'}`;
}

/**
 * The sets the filters keep. Sets are stored in lbs and the minimum is typed in `unit`, so each
 * set is compared in `unit`; a bodyweight lift's set as its total load, as it is shown (#2976).
 */
export function filterLiftSets<R extends LiftRecordResponse>(sets: readonly R[], { minWeight, dateContains }: LiftSetFilters, unit: WeightUnit): R[] {
  return sets.filter((r) => {
    if (minWeight !== '' && convertWeight(loggedTotalLoad(r), 'lbs', unit) < Number(minWeight)) return false;
    if (dateContains !== '' && !r.date.includes(dateContains)) return false;
    return true;
  });
}
