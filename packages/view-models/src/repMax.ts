import { estimateOneRepMax, estimateRepMax, formatWeight, MAX_ESTIMATE_REPS } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';

/**
 * The rep-max calculator, the same on web and mobile: from one set's weight and reps, the
 * estimated one-rep max and the weight for each rep count, rounded down. It only calculates.
 */

/** The rep counts the table estimates a weight for. */
export const REP_MAX_REP_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** What the lifter can round estimates down to, in their preferred unit. */
export const REP_MAX_ROUNDING_OPTIONS = [1.25, 2.5, 5, 10] as const;

/** Past this, a weight is a typing slip, such as a stray exponent. */
const MAX_WEIGHT = 9999;

export const REP_MAX_UNREADABLE = 'Enter a number.';

export function repMaxWeightMessage(text: string, unit: WeightUnit): string | null {
  if (text === '') return null;
  const weight = Number(text);
  if (!(weight > 0)) return 'Enter a weight above 0.';
  if (weight > MAX_WEIGHT) return `Enter a weight up to ${formatWeight(MAX_WEIGHT, unit, unit)}.`;
  return null;
}

export function repMaxRepsMessage(text: string): string | null {
  if (text === '') return null;
  const reps = Number(text);
  if (!Number.isFinite(reps) || reps <= 0) return 'Enter at least 1 rep.';
  if (!Number.isInteger(reps)) return 'Enter a whole number of reps.';
  if (reps > MAX_ESTIMATE_REPS) return `The estimate only works up to ${MAX_ESTIMATE_REPS} reps.`;
  return null;
}

export interface RepMaxResult {
  weightError: string | null;
  repsError: string | null;
  /** 0 when there is nothing to estimate. */
  oneRepMax: number;
  /** Each rep count's estimate, 0 where it floors to nothing; empty with no one-rep max. */
  rows: { reps: number; weight: number }[];
}

/**
 * The calculator's answer for what is typed. `unreadable` says an input holds text the field
 * couldn't read as a number (a browser's number input reports it as empty).
 */
export function repMaxResult(
  weight: string,
  reps: string,
  increment: number,
  unit: WeightUnit,
  unreadable: { weight?: boolean; reps?: boolean } = {},
): RepMaxResult {
  const weightInputError = unreadable.weight ? REP_MAX_UNREADABLE : repMaxWeightMessage(weight, unit);
  const repsError = unreadable.reps ? REP_MAX_UNREADABLE : repMaxRepsMessage(reps);
  const canEstimate = weight !== '' && reps !== '' && !weightInputError && !repsError;
  const oneRepMax = canEstimate ? estimateOneRepMax(Number(weight), Number(reps), increment) : 0;
  // A valid set can still floor to nothing: 2 lbs × 1 is under one increment.
  const weightError =
    weightInputError ??
    (canEstimate && oneRepMax === 0 ?
      `Too light to estimate: estimates round down to the nearest ${formatWeight(increment, unit, unit)}.`
    : null);
  const rows =
    oneRepMax > 0 ?
      REP_MAX_REP_COUNTS.map((count) => ({ reps: count, weight: estimateRepMax(Number(weight), Number(reps), count, increment) }))
    : [];
  return { weightError, repsError, oneRepMax, rows };
}
