// Configuration constants for core logic
//
// The Google-Sheets-era dashboard keys and sheet header constants that used to
// live here moved with their only consumers to
// `archive/packages-core-gas-sheets/src/constants/sheets-config.ts` (issue #979).

export const WARMUP_BASE_REPS = 5;

export const PROG_SPEC_WARMUP_PCTS = (
  warmUpPcts: string,
  delimiter: string = ",",
) =>
  `${warmUpPcts}`
    .trim()
    .split(delimiter)
    .map((pct) => parseFloat(pct));

export const MROUND = (number: number, multiple: number) => {
  // A zero multiple (e.g. a custom program saved with increment 0) would divide
  // by zero and yield NaN. Degrade safely to the unrounded value instead.
  if (multiple === 0) return number;
  return Math.round(number / multiple) * multiple;
};

export const ESTIMATE_FLOOR_INCREMENT = 2.5;

// Floors down to the nearest lower multiple of `increment` (default 2.5 lb
// plates), for formula-derived estimates — see docs/standards/training-max-precision.md.
// Zero-guard matches MROUND above: degrade to the unrounded value instead of dividing by zero.
export const floorToIncrement = (value: number, increment = ESTIMATE_FLOOR_INCREMENT): number => {
  if (increment === 0) return value;
  return Math.floor(value / increment) * increment;
};

/** What a row's set order and set targets are read from (#1819). */
export type SetPlanRow = {
  sets: number;
  reps: number;
  wtDecrementPct: number;
  ascending?: boolean | null;
  setReps?: readonly number[] | null;
};

/**
 * A row's working-set percentages of its load, in the order the sets are done (#1819): descending
 * from set 1, or, for an ascending row, the same list reversed, so the heaviest set is the last.
 */
export const rowWorkPcts = (spec: SetPlanRow): number[] => {
  const pcts = PROG_SPEC_WORK_PCTS(spec.sets, spec.wtDecrementPct) as number[];
  return spec.ascending === true ? pcts.reverse() : pcts;
};

/** The number of a row's top set, the one at its load that moves the max (#1819): its last when ascending, else 1. */
export const topSetNum = (spec: SetPlanRow): number => (spec.ascending === true ? spec.sets : 1);

/** A working set's rep target (#1819): the row's per-set target for it when it has them, else the row's `reps`. */
export const setRepsTarget = (spec: SetPlanRow, setNum: number): number => spec.setReps?.[setNum - 1] ?? spec.reps;

/**
 * A row's stored per-set targets kept by a save or import that didn't send them (#1819), or none
 * once the row's set count no longer matches them, as the program editor clears them.
 */
export const keptSetReps = <T extends readonly number[] | null | undefined>(stored: T, sets: number): T | null =>
  stored != null && stored.length > 0 && stored.length !== sets ? null : stored;

export const PROG_SPEC_WORK_PCTS = (
  numSets: number,
  wtDecrementPct: number,
) => {
  // Each set i gets work percentage (1 - i * wtDecrementPct). When wtDecrementPct
  // is large relative to numSets the final set goes negative, which would produce
  // a negative prescribed weight. Reject rather than silently emit bad sets.
  const minPct = 1 - (numSets - 1) * wtDecrementPct;
  if (minPct < 0) {
    throw new RangeError(
      `wtDecrementPct ${wtDecrementPct} produces a negative work percentage ` +
        `(${minPct}) over ${numSets} sets; it must be at most ${1 / (numSets - 1)}.`,
    );
  }
  return Array(numSets)
    .fill(1)
    .reduce((acc, num) => {
      acc.push(num - acc.length * wtDecrementPct);
      return acc;
    }, []);
};
