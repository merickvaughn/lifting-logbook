import type { FocusPoolEntry, FocusStyle } from '@lifting-logbook/types';
import { MROUND, rowWorkPcts, setRepsTarget, topSetNum, type SetPlanRow } from '../constants/config';

/**
 * A catalog program's progression style, copied from its row once (#2540), so a later change to
 * the program doesn't move anyone's focus block. `styles.test.ts` pins each to its row.
 */
export interface FocusStyleSpec {
  /** The program row's set shape: sets, reps, `wtDecrementPct`, `ascending`, `amrap`. */
  row: SetPlanRow & { amrap: boolean };
  /** The share of the training max the top set is done at (the row's `loadPct`, or 1). */
  share: number;
  /**
   * How the max rises: `amrap_gated` when the top set reaches its target, `linear` when every
   * set does (`updateMaxes.ts`, `proposedMax`).
   */
  rule: 'amrap_gated' | 'linear';
}

export const FOCUS_STYLE_SPECS: Readonly<Record<FocusStyle, FocusStyleSpec>> = {
  // The RPT program's rows (and Leangains' main lifts): 3 x 6, each set 10% lighter, the top
  // set all-out, on `amrap_gated` (presets/index.ts).
  reverse_pyramid: {
    row: { sets: 3, reps: 6, wtDecrementPct: 0.1, ascending: false, amrap: true },
    share: 1,
    rule: 'amrap_gated',
  },
  // German Volume Training's upper-body rows: 10 x 10 at 2/3 of the max, on `linear`.
  ten_by_ten: {
    row: { sets: 10, reps: 10, wtDecrementPct: 0, ascending: false, amrap: false },
    share: 2 / 3,
    rule: 'linear',
  },
};

/** A pool entry that runs a program's style. */
export type StyledPoolEntry = FocusPoolEntry & { style: FocusStyle };

export function isStyled(entry: FocusPoolEntry): entry is StyledPoolEntry {
  return entry.style !== undefined;
}

/**
 * `entry` with its sets and rep range set to its style's, so everything that reads them (the
 * day's selection and budget, a deload's cut) plans the sets the style does. The API's JSON
 * reader and the setup page both apply it, so a style can't be stored with other sets.
 */
export function withStyleShape(entry: FocusPoolEntry): FocusPoolEntry {
  if (entry.style === undefined) return entry;
  const { row } = FOCUS_STYLE_SPECS[entry.style];
  return { ...entry, sets: row.sets, repsLow: row.reps, repsHigh: row.reps };
}

/** Whether `lastReps` met the style's rule for raising the max. */
function styleProgressed(style: FocusStyle, lastReps: readonly number[] | undefined): boolean {
  const { row, rule } = FOCUS_STYLE_SPECS[style];
  if (lastReps === undefined || lastReps.length === 0) return false;
  const reached = (reps: number, setNum: number) => reps >= setRepsTarget(row, setNum);
  if (rule === 'amrap_gated') {
    const top = topSetNum(row);
    const reps = lastReps[top - 1];
    return reps !== undefined && reached(reps, top);
  }
  return lastReps.length >= row.sets && lastReps.every((reps, i) => reached(reps, i + 1));
}

export interface StyleSets {
  /** Each set's rep target, in the order the sets are done. */
  reps: number[];
  /** Each set's weight, in the order the sets are done. */
  weights: number[];
  /** The set done all-out (1-based), or null when none is. */
  amrapSet: number | null;
  progressed: boolean;
}

/**
 * The style's first `sets` sets for `entry`. The top weight is the share of the entry's training
 * max, rounded to `increment`, plus the increment when the last session met the style's rule;
 * each set is its percent of that, rounded the same way. A plan trimmed to fewer sets keeps the
 * first ones, which for a reverse pyramid start with the top set.
 */
export function styleSets(entry: StyledPoolEntry, sets: number, increment: number): StyleSets {
  const { row, share } = FOCUS_STYLE_SPECS[entry.style];
  const progressed = styleProgressed(entry.style, entry.lastReps);
  const top = MROUND(entry.trainingMax * share, increment) + (progressed ? increment : 0);
  const pcts = rowWorkPcts(row).slice(0, Math.min(sets, row.sets));
  const topSet = topSetNum(row);
  return {
    reps: pcts.map((_, i) => setRepsTarget(row, i + 1)),
    weights: pcts.map((pct) => MROUND(top * pct, increment)),
    amrapSet: row.amrap && topSet <= pcts.length ? topSet : null,
    progressed,
  };
}

/**
 * The training max a logged session was done at: the heaviest set's weight over the style's
 * share. That weight is directly known, so it isn't rounded to a plate increment
 * (docs/standards/training-max-precision.md, rule 1); only the division's float noise is, to a
 * hundredth, so working the top weight back out of it gives that weight.
 */
export function styleMaxFromSession(style: FocusStyle, weights: readonly number[]): number {
  return Math.round((Math.max(...weights) / FOCUS_STYLE_SPECS[style].share) * 100) / 100;
}
