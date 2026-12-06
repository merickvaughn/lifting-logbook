import { lookupByStoredId, movesLiftMax, proposeMaxReset, type FinishedLift } from '@lifting-logbook/core';
import type { LiftModificationMaxMode, LiftRecordResponse } from '@lifting-logbook/types';
import type { MaxResetRow } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/MaxResetDialog';

/**
 * What Finish workout reads one lift's non-cycle sets against (#1719): the lift as the active
 * program names it, with its type, target and increment from the program's row and its training max.
 * The sets weren't planned, so the lift reads as one the day added, at its whole max.
 */
export type NonCycleResetBasis = Omit<FinishedLift, 'logged'>;

/** The program Finish workout offers to reset maxes in, and what it reads each lift against (#1719). */
export interface NonCycleMaxReset {
  program: string;
  lifts: NonCycleResetBasis[];
}

/** Modification modes aren't read here, so a set with a modification moves no max (`movesLiftMax`). */
const NO_MODES: ReadonlyMap<string, LiftModificationMaxMode> = new Map();

/**
 * The training-max resets Finish workout offers for a non-cycle workout (#1719): one per lift the
 * active program has a basis for, read from its sets that can move a max and aren't held yet. A set
 * stored under a catalog id or another spelling finds its lift as History does (#1135). Complex sets
 * and a lift's later occurrences are left out, as `updateMaxes` leaves them out.
 *
 * Only a raise is offered. The sets weren't done against the max, so a lighter top set says nothing
 * about it: a volume day at 70% would otherwise offer to cut the max to 70%.
 */
export function nonCycleMaxResets(
  records: readonly LiftRecordResponse[],
  bases: readonly NonCycleResetBasis[],
): MaxResetRow[] {
  const basisFor = lookupByStoredId(bases.map((basis) => [basis.lift, basis] as const));
  const setsByLift = new Map<NonCycleResetBasis, LiftRecordResponse[]>();
  for (const record of records) {
    if (record.holdsMax) continue;
    const { modifications, ...set } = record;
    if (!movesLiftMax({ ...set, ...(modifications && { modifications: modifications.map((m) => m.id) }) }, NO_MODES)) {
      continue;
    }
    const basis = basisFor(record.lift);
    if (basis) setsByLift.set(basis, [...(setsByLift.get(basis) ?? []), record]);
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
