import {
  addDaysUTC,
  isIsoDate,
  liftIdFor,
  movesLiftMax,
  parseIsoDate,
  proposeMaxReset,
  toIsoDate,
  type FinishedLift,
} from '@lifting-logbook/core';
import type { LiftModificationMaxMode, LiftRecordResponse } from '@lifting-logbook/types';
import type { MaxResetRow } from './workoutLogger/types';

/**
 * What Finish workout reads one lift's non-cycle sets against (#1719): the lift as the active
 * program names it, with its type, target and increment from the program's row and its training max.
 * The sets weren't planned, so the lift reads as one the day added, at its whole max.
 */
export interface NonCycleResetBasis extends Omit<FinishedLift, 'logged'> {
  /**
   * The day ("YYYY-MM-DD", UTC) the lift's max was last set, as the API stamps it. A set from before
   * it says nothing new about it.
   */
  since: string;
}

/** The program Finish workout offers to reset maxes in, and what it reads each lift against (#1719). */
export interface NonCycleMaxReset {
  program: string;
  lifts: NonCycleResetBasis[];
  /** The lifter's custom lifts, by id and name, so a set under one is read as that lift alone. */
  customLifts: { id: string; name: string }[];
}

/** Modification modes aren't read here, so a set with a modification moves no max (`movesLiftMax`). */
const NO_MODES: ReadonlyMap<string, LiftModificationMaxMode> = new Map();

/**
 * The first day whose sets are read against a max set on `since`. `since` is a UTC day and a set's
 * date is the lifter's own, which can be a day either side of it, so a day before counts too: a set
 * done the evening the max was set, west of UTC, is dated the day before `since`. A `since` that isn't
 * a day the API writes sets no limit, rather than keep Finish from ever reading the lift.
 */
const firstDayFor = (since: string) => (isIsoDate(since) ? toIsoDate(addDaysUTC(parseIsoDate(since), -1)) : '');

/**
 * The training-max resets Finish workout offers for a non-cycle workout (#1719): one per lift the
 * active program has a basis for, read from its sets that can move a max, aren't held yet, and were
 * done on or after the day the max was last set (a day's slack, see {@link firstDayFor}). Complex sets
 * and a lift's later occurrences are left out, as `updateMaxes` leaves them out.
 *
 * A set finds the program's lift of the same name, and failing that one spelled another way or named
 * by its catalog id (`Squat` or `back-squat` for a program's `Back Squat`), as the page's reference
 * line finds its max: a non-cycle set fills no slot, so #1135's reason for keeping names apart doesn't
 * apply. That match is taken only when one lift in the program has it, so a set never picks between
 * two of the program's lifts. A custom lift's set, under its id (#1290) or its name, finds a program
 * row naming the same custom lift either way (#1750), again only when one row does. A custom lift and
 * a catalog lift are matched only by the same name, either way round: a custom lift isn't the catalog
 * lift its name may resemble.
 *
 * Only a raise is offered. The sets weren't done against the max, so a lighter top set says nothing
 * about it: a volume day at 70% would otherwise offer to cut the max to 70%.
 */
export function nonCycleMaxResets(
  records: readonly LiftRecordResponse[],
  bases: readonly NonCycleResetBasis[],
  customLifts: readonly { id: string; name: string }[],
): MaxResetRow[] {
  // A custom lift is stored under its id (as import stores it) or its name, by a set and by a
  // program row alike (#1750).
  const customOf = (lift: string) => customLifts.find((custom) => custom.id === lift || custom.name === lift);
  const basisFor = (name: string): NonCycleResetBasis | undefined => {
    const exact = bases.find((basis) => basis.lift === name);
    if (exact) return exact;
    const custom = customOf(name);
    if (custom) {
      const same = bases.filter((basis) => customOf(basis.lift)?.id === custom.id);
      return same.length === 1 ? same[0] : undefined;
    }
    // A catalog id is matched this way too, so an imported `lateral-raise` set doesn't pick between
    // a program's `Lateral Raises` and `Lateral Raise` either.
    const id = liftIdFor(name);
    // Nor does a catalog lift's set find a custom lift named like it.
    const spellings = bases.filter((basis) => !customOf(basis.lift) && liftIdFor(basis.lift) === id);
    return spellings.length === 1 ? spellings[0] : undefined;
  };
  const setsByLift = new Map<NonCycleResetBasis, LiftRecordResponse[]>();
  for (const record of records) {
    if (record.holdsMax) continue;
    const { modifications, ...set } = record;
    if (!movesLiftMax({ ...set, ...(modifications && { modifications: modifications.map((m) => m.id) }) }, NO_MODES)) {
      continue;
    }
    const basis = basisFor(record.lift);
    if (basis && record.date.slice(0, 10) >= firstDayFor(basis.since)) {
      setsByLift.set(basis, [...(setsByLift.get(basis) ?? []), record]);
    }
  }
  return [...setsByLift].flatMap(([basis, sets]) => {
    const proposal = proposeMaxReset({
      ...basis,
      logged: sets.map(({ setNum, weight, reps }) => ({ setNum, weight, reps })),
    });
    return proposal && proposal.proposedMax > proposal.currentMax
      ? [{ ...proposal, recordIds: sets.map((s) => s.id), readSets: [] }]
      : [];
  });
}
