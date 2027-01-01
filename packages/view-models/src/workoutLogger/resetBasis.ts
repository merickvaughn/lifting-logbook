import { setRepsTarget, topSetNum } from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse, WorkoutLiftResponse } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_INCREMENT } from '@lifting-logbook/types/values';
import type { ProgressionPlan } from '../workoutPlan';
import type { ComplexSlot, LiftData } from './types';

// What Finish workout's training-max resets read for each lift and complex (#1580, #1594), built once
// for the web's workout page and the phone's Workout tab (#3543), so both offer the same resets
// (ADR-050 decision 6).

/**
 * Whether the workout is in a test or deload week, read from any row: a lift added for the day has
 * none of its own (#1580). No reset is offered then (PR #2465).
 */
export function isOffWeek(liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[]): boolean {
  return liftSpecs.some((s) => s?.weekType !== undefined);
}

/** What {@link liftResetBasis} reads. */
export interface LiftResetBasisInputs {
  workoutLift: Pick<WorkoutLiftResponse, 'occurrence' | 'groupTiming' | 'lastSet'>;
  spec: LiftingProgramSpecResponse | undefined;
  progression: ProgressionPlan | undefined;
  /** The lift's training max, 0 with none. */
  trainingMax: number;
  /** The plan's working sets alone, before any logged past it (`planLoggerLift`'s `workSets`). */
  workSets: readonly { setNum: number; totalLoad: number }[];
  offWeek: boolean;
}

/**
 * A lift's reset basis (#1580), for a lift whose sets the end-of-macrocycle pass would read as it
 * does: a lift's first occurrence (#1027), on a row that moves its max (#1527), in a training week.
 * A swap's plan is the slot's row priced from its own max, and the logger reads only the sets stored
 * under it; a bodyweight lift is read in total load (#1608). Undefined where no reset is offered.
 */
export function liftResetBasis({
  workoutLift: wl,
  spec,
  progression,
  trainingMax,
  workSets,
  offWeek,
}: LiftResetBasisInputs): LiftData['resetBasis'] {
  if (!progression || wl.occurrence || spec?.holdsMax === true || offWeek) return undefined;
  // A work/rest round ends on the clock (#2150): no last-set plan, and every round aims at the top set.
  const workRest = wl.groupTiming?.kind === 'workrest';
  return {
    type: progression.rule.type,
    target: spec ? spec.reps : progression.rule.repsHigh,
    increment: progression.rule.increment,
    loadShare: spec?.loadPct ?? 1,
    // A stored max of 0 is no max: #1246's dialog asks for one instead.
    trainingMax: trainingMax > 0 ? trainingMax : null,
    // Each set's own target when the row gives them (#1819), which the reset reads in place of `target`.
    planned: workSets.map((p) => ({
      setNum: p.setNum,
      weight: p.totalLoad,
      ...(spec?.setReps && { reps: setRepsTarget(spec, workRest ? topSetNum(spec) : p.setNum) }),
    })),
    // The slot's last-set plan, which a swapped-in lift keeps (#1740); a clock has no room for one.
    ...(wl.lastSet && !workRest && { lastSet: wl.lastSet }),
    // The row's increment, which the plan's drops round to, so the reset reads the drops the set's
    // plan could give it (#1741).
    ...(spec && { lastSetIncrement: spec.increment }),
  };
}

/** What {@link complexResetBasis} reads. */
export interface ComplexResetBasisInputs {
  /** The complex's id, from the slot's lift (`complexIdOf`). */
  complexId: string | undefined;
  /** The complex as planned (`planComplex`). */
  planned: { complex: { ownMax?: boolean }; tm: number };
  spec: LiftingProgramSpecResponse | undefined;
  added: boolean;
  /** The slot's planned working weights. */
  workWeights: number[];
  offWeek: boolean;
}

/**
 * A complex's reset basis (#1594), for a complex with a max of its own, on a row that doesn't hold
 * the max, in a training week. A complex added for the day has no row: it is done at its max. A
 * complex the day plans twice is asked about once (`maxResetRows`).
 */
export function complexResetBasis({
  complexId,
  planned,
  spec,
  added,
  workWeights,
  offWeek,
}: ComplexResetBasisInputs): ComplexSlot['resetBasis'] {
  if (complexId === undefined || !planned.complex.ownMax || spec?.holdsMax === true || offWeek) return undefined;
  return {
    complexId,
    trainingMax: planned.tm,
    loadShare: spec?.loadPct ?? 1,
    increment: spec?.increment ?? DEFAULT_WEIGHT_INCREMENT,
    added,
    planned: workWeights,
  };
}
