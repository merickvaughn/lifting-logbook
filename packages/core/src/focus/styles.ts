import type { FocusPoolEntry, FocusStyle, MuscleGroup } from '@lifting-logbook/types';
import { builtInLiftFor } from '../catalog/builtInLift';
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
   * set does (`updateMaxes.ts`, `proposedMax`); `wave` by the increment once per wave whose
   * 5/3/1 week was logged, as `percent_wave` does (#2570).
   */
  rule: 'amrap_gated' | 'linear' | 'wave';
  /**
   * A wave's weeks in order, each with its own row and share (#2570). `row` and `share` above are
   * week 1's, which set the lift's stored sets and rep range.
   */
  weeks?: readonly { row: SetPlanRow & { amrap: boolean }; share: number }[];
}

/**
 * 5/3/1's weeks as the catalog's 5/3/1 program plans its main lift (`bbbRows`, order 1): three
 * ascending sets up to 85%, 90% and 95% of the max, each 10 points of the max under the next, the
 * last set all-out; then a deload at 40, 50 and 60%.
 */
const waveWeekSpec = (top: number, reps: number, setReps?: readonly number[], deload = false) => ({
  row: { sets: 3, reps, wtDecrementPct: 0.1 / top, ascending: true, amrap: !deload, ...(setReps ? { setReps } : {}) },
  share: top,
});
const WAVE_531_WEEK_1 = waveWeekSpec(0.85, 5);
const WAVE_531_WEEKS = [WAVE_531_WEEK_1, waveWeekSpec(0.9, 3), waveWeekSpec(0.95, 1, [5, 3, 1]), waveWeekSpec(0.6, 5, undefined, true)];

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
  wave_531: { ...WAVE_531_WEEK_1, rule: 'wave', weeks: WAVE_531_WEEKS },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from `start` to `day` (ISO dates), or 0 when `day` is before `start`. */
const daysSince = (start: string, day: string): number => Math.max(0, Math.round((Date.parse(day) - Date.parse(start)) / DAY_MS));

/** The week of the wave (1-4) a day falls in, counted in whole weeks from `waveStart` (#2570). */
export const waveWeek = (waveStart: string, day: string): number => (Math.floor(daysSince(waveStart, day) / 7) % 4) + 1;

/** Which wave (0 for the first) a day falls in, counted from `waveStart`. */
export const waveIndex = (waveStart: string, day: string): number => Math.floor(daysSince(waveStart, day) / 28);

/** The week of the wave 5/3/1's 95% week is, which raises the max once logged. */
export const WAVE_RAISE_WEEK = 3;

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

/** Whether a pool entry runs a wave style, whose week comes from the calendar (#2570). */
export function isWaveEntry(entry: FocusPoolEntry | undefined): entry is StyledPoolEntry {
  return entry?.style !== undefined && FOCUS_STYLE_SPECS[entry.style].rule === 'wave';
}

/**
 * `next` with each wave lift's `waveStart` set (#2570): kept from `prior` when the same lift was
 * already on a wave there, else `day`, the day the lift starts its wave: today, or the block's
 * start when it hasn't started. `prior` is the block's own pool on an edit, and on a create the
 * pool of the series block it follows, so a block queued to follow another keeps the wave going.
 * Any other lift has none. What a client sent is ignored, so the wave can't be moved by editing
 * the pool.
 */
export function withWaveStarts(prior: readonly FocusPoolEntry[], next: FocusPoolEntry[], day: string): FocusPoolEntry[] {
  return next.map((entry) => {
    const { waveStart: _sent, ...rest } = entry;
    if (!isWaveEntry(entry)) return rest;
    const old = prior.find((candidate) => candidate.lift === entry.lift);
    return { ...rest, waveStart: (isWaveEntry(old) ? old.waveStart : undefined) ?? day };
  });
}

/** The muscles that make a lift lower-body for {@link defaultWaveRaise}. */
const LOWER_BODY_MUSCLES: ReadonlySet<MuscleGroup> = new Set(['Quads', 'Hamstrings', 'Glutes', 'Adductors', 'Calves']);

/**
 * What a wave lift's max rises by once per wave when the lifter hasn't set it (#2595): Wendler's
 * 5 lb for an upper-body lift and 10 lb for a lower-body one, as the catalog's 5/3/1 program
 * raises its main lifts (`bbbRows`). A catalog lift is lower-body when one of its primary muscles
 * is a leg or hip muscle; a custom lift, which the catalog can't place, gets 5.
 */
export function defaultWaveRaise(lift: string): number {
  const primary = builtInLiftFor(lift)?.muscles.primary ?? [];
  return primary.some((muscle) => LOWER_BODY_MUSCLES.has(muscle)) ? 10 : 5;
}

/** What `entry`'s max rises by once per wave: its own `waveRaise`, else {@link defaultWaveRaise}. */
export const waveRaiseOf = (entry: FocusPoolEntry): number => entry.waveRaise ?? defaultWaveRaise(entry.lift);

/**
 * The training max a wave lift plans `day` from. A raise is recorded once the wave's 5/3/1 week
 * is logged, but it is for the next wave: the rest of the wave, the deload week and a workout
 * still being logged included, plans from the max before it, less what it rose by (`lastRaise`).
 */
export function waveMax(entry: StyledPoolEntry, day: string): number {
  const { waveStart, lastDate } = entry;
  if (waveStart === undefined || lastDate === undefined || lastDate < waveStart) return entry.trainingMax;
  const raisedThisWave =
    waveWeek(waveStart, lastDate) === WAVE_RAISE_WEEK && waveIndex(waveStart, lastDate) === waveIndex(waveStart, day);
  return raisedThisWave ? Math.max(0, entry.trainingMax - (entry.lastRaise ?? waveRaiseOf(entry))) : entry.trainingMax;
}

/**
 * What a wave lift's max rises by for the wave `day` falls in: what it rose by, once this wave's
 * week 3 is logged, else the entry's raise. So a raise changed mid-wave is named only for the next.
 */
export function waveRaiseOn(entry: StyledPoolEntry, day: string): number {
  const max = waveMax(entry, day);
  return max < entry.trainingMax ? entry.trainingMax - max : waveRaiseOf(entry);
}

/** Whether `lastReps` met the style's rule for raising the max. */
function styleProgressed(style: FocusStyle, lastReps: readonly number[] | undefined): boolean {
  const { row, rule } = FOCUS_STYLE_SPECS[style];
  // The wave's max moves once per wave, when the plan is read (`recordLastSessions`).
  if (rule === 'wave' || lastReps === undefined || lastReps.length === 0) return false;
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
  /** For a wave, the week of the wave planned. */
  waveWeek?: number;
  /** For a wave, the training max its weeks plan from, before any raise this wave earned. */
  waveMax?: number;
}

/**
 * The style's first `sets` sets for `entry`. The top weight is the share of the entry's training
 * max, rounded to `increment`, plus the increment when the last session met the style's rule;
 * each set is its percent of that, rounded the same way. A plan trimmed to fewer sets keeps the
 * first ones: for a reverse pyramid they start with the top set, and for the wave, whose sets
 * rise, they leave the heaviest out.
 *
 * A wave plans the week `day` falls in, counted from the entry's `waveStart` (week 1 without
 * one), from the max before a raise its own wave earned (`waveMax`).
 */
export function styleSets(entry: StyledPoolEntry, sets: number, increment: number, day: string): StyleSets {
  const spec = FOCUS_STYLE_SPECS[entry.style];
  const week = spec.weeks && entry.waveStart !== undefined ? waveWeek(entry.waveStart, day) : 1;
  const { row, share } = spec.weeks?.[week - 1] ?? spec;
  const progressed = styleProgressed(entry.style, entry.lastReps);
  const max = spec.weeks ? waveMax(entry, day) : entry.trainingMax;
  const top = MROUND(max * share, increment) + (progressed ? increment : 0);
  const pcts = rowWorkPcts(row).slice(0, Math.min(sets, row.sets));
  const topSet = topSetNum(row);
  return {
    reps: pcts.map((_, i) => setRepsTarget(row, i + 1)),
    // A wave's sets are each their own share of the max, rounded once, as the program plans its
    // main lift (docs/standards/training-max-precision.md); rounding them from the rounded top
    // set put week 3's 75% set a plate under week 1's (#2582).
    weights: pcts.map((pct) => MROUND((spec.weeks ? max * share : top) * pct, increment)),
    amrapSet: row.amrap && topSet <= pcts.length ? topSet : null,
    progressed,
    ...(spec.weeks ? { waveWeek: week, waveMax: max } : {}),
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
