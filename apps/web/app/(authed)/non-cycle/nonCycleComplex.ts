import { complexLift } from '@lifting-logbook/core';
import type { BarbellComplexResponse, LiftRecordResponse } from '@lifting-logbook/types';
import type { TimerPlanInput } from '@/lib/timerPlan';
import { intervalRounds } from '@/lib/workoutPlan';
import type { ComplexSlot } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/types';

/**
 * A complex as a non-cycle workout's card shows it (#1571). There is no program row, so nothing is
 * planned from percentages: the card starts at the complex's own training max when it has one,
 * and otherwise at the weight its logged rounds were done at, or empty. `ordinal` is its place
 * among the workout's complexes, which places its sets (`complexSetKey`).
 */
export function nonCycleComplexSlot(
  complex: BarbellComplexResponse,
  ordinal: number,
  records: readonly LiftRecordResponse[],
): ComplexSlot {
  const ownMax = complex.trainingMax ?? undefined;
  return {
    complex: {
      found: true,
      name: complex.name,
      components: complex.components,
      ...(complex.interval != null && { interval: complex.interval }),
      ...(ownMax !== undefined && { ownMax: true as const }),
      missing: [],
    },
    tm: ownMax ?? 0,
    workWeights: ownMax === undefined ? [] : [ownMax],
    ordinal,
    logged: records.flatMap((r) =>
      r.complex === complex.name && r.complexRound !== undefined
        ? [{ id: r.id, setNum: r.setNum, weight: r.weight, reps: r.reps, lift: r.lift, complexRound: r.complexRound }]
        : [],
    ),
    // A non-cycle workout is being done when it's open, so a timed complex can always be timed.
    timerAvailable: true,
  };
}

/**
 * What the timer counts for a timed complex in a non-cycle workout: its rounds, each shown as one
 * round at its own max as a program row's round is, named and timed by the complex. `null` for a
 * complex without timing, which the page doesn't time.
 */
export function nonCycleTimerInput(complex: BarbellComplexResponse): TimerPlanInput | null {
  if (complex.interval == null) return null;
  const weight = complex.trainingMax ?? 0;
  const reps = 1;
  return {
    lift: complexLift(complex.id),
    tm: weight,
    activationMovement: undefined,
    plannedSets: intervalRounds([{ type: 'work', setLabel: 'Set 1', weight, reps }], complex.interval),
    complex: { name: complex.name, interval: complex.interval },
  };
}
