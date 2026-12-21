import type { FocusBlock, FocusPoolEntry, FocusStyle } from '@lifting-logbook/types';
import { MROUND } from '../constants/config';
import { isStyled, styleSets, waveRaiseOn } from './styles';

export type FocusPrescription =
  | {
      progression: 'double';
      sets: number;
      repsLow: number;
      repsHigh: number;
      weight: number;
      lastReps: readonly number[] | null;
      /** Every last rep reached `repsHigh`, so `weight` is up by the increment. */
      progressed: boolean;
    }
  | { progression: 'manual'; sets: number; reps: number; weight: number }
  | { progression: 'percent_wave'; sets: number; reps: number; weight: number; percent: number; trainingMax: number }
  | { progression: 'rpe'; sets: number; reps: number; rpe: number; repsInReserve: number }
  | {
      progression: 'style';
      style: FocusStyle;
      sets: number;
      reps: readonly number[];
      weights: readonly number[];
      amrapSet: number | null;
      trainingMax: number;
      lastReps: readonly number[] | null;
      /** The last session met the style's rule, so the weights are up by the increment. */
      progressed: boolean;
      /** For the 5/3/1 wave, the week of the wave planned (#2570). */
      waveWeek?: number;
      /** For the 5/3/1 wave, the max its weeks plan from, before a raise it earned (#2582). */
      waveMax?: number;
      /**
       * For the 5/3/1 wave, what the max rises by for this wave: the entry's raise, or once week 3
       * is logged, what it rose by (`waveRaiseOn`, #2582, #2595).
       */
      waveRaise?: number;
    };

/**
 * A focus lift's prescription for `sets` sets under its block's progression.
 *
 * Manual progression uses the entry's weight as entered, never rounded. Double progression
 * does too, until every rep in `lastReps` reached `repsHigh`: then the plan is that weight
 * plus `increment`, from the bottom of the range (#1213). Nothing is stored for it, so
 * `recordLastSessions` records the weight `lastReps` were done at as `weight` (#1221).
 *
 * A percent of training max is a computed per-workout weight, so it rounds to the nearest
 * loadable plate combination at the program's configured `increment`
 * (docs/standards/training-max-precision.md, rule 3). Its max moves when the block rolls
 * over (`expandRollovers`).
 *
 * A lift with a `style` runs that program's style whatever its block's progression (#2540):
 * `styleSets` works its sets out from its training max and its last session, and for the 5/3/1
 * wave from the week of the wave `day` falls in, less what its 5/3/1 week raised the max by while
 * that raise waits for the next wave (#2570, #2595).
 */
export function prescribe(
  block: Pick<FocusBlock, 'progression'>,
  entry: FocusPoolEntry,
  sets: number,
  increment: number,
  day: string,
): FocusPrescription {
  if (isStyled(entry)) {
    const planned = styleSets(entry, sets, increment, day);
    return {
      progression: 'style',
      style: entry.style,
      sets: planned.weights.length,
      reps: planned.reps,
      weights: planned.weights,
      amrapSet: planned.amrapSet,
      trainingMax: entry.trainingMax,
      lastReps: entry.lastReps ?? null,
      progressed: planned.progressed,
      ...(planned.waveWeek !== undefined ? { waveWeek: planned.waveWeek, waveMax: planned.waveMax, waveRaise: waveRaiseOn(entry, day) } : {}),
    };
  }
  const progression = block.progression;
  switch (progression) {
    case 'manual':
      return { progression, sets, reps: entry.repsHigh, weight: entry.weight };
    case 'percent_wave':
      return {
        progression,
        sets,
        reps: entry.repsHigh,
        weight: MROUND((entry.trainingMax * entry.percent) / 100, increment),
        percent: entry.percent,
        trainingMax: entry.trainingMax,
      };
    case 'rpe':
      return { progression, sets, reps: entry.repsHigh, rpe: entry.rpe, repsInReserve: 10 - entry.rpe };
    case 'double': {
      const last = entry.lastReps ?? [];
      const progressed = last.length > 0 && last.every((reps) => reps >= entry.repsHigh);
      return {
        progression,
        sets,
        repsLow: entry.repsLow,
        repsHigh: entry.repsHigh,
        weight: progressed ? entry.weight + increment : entry.weight,
        lastReps: entry.lastReps ?? null,
        progressed,
      };
    }
    default: {
      const unknown: never = progression;
      throw new Error(`Unknown focus progression: ${String(unknown)}`);
    }
  }
}
