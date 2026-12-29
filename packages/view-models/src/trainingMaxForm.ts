import { builtInLiftFor } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  TrainingMaxResponse,
  UpdateTrainingMaxesRequest,
  WeightUnit,
} from '@lifting-logbook/types';

/**
 * Settings → Training Maxes' table of maxes, the same on web and mobile (#3163): the rows' names,
 * starting values, checks and the body Save sends.
 */

/**
 * Resolve the numeric-input `step` for each training-max row.
 *
 * The step honors the lift's per-program plate increment when the active
 * program's specs define one (e.g. Squat steps by 10, Weighted Pull-ups by
 * 2.5). A lift with no matching spec row — e.g. a stale training max carried
 * over from a previously-active program — falls back to `defaultIncrement`,
 * which the caller derives from the user's `defaultWeightIncrement` setting
 * (itself already defaulted to `DEFAULT_WEIGHT_INCREMENT` when unset).
 *
 * `step` only drives the spinner buttons; it never rounds the directly-known
 * training-max value the user typed (see docs/standards/training-max-precision.md).
 *
 * The returned map contains an entry for every lift in `lifts` so callers can
 * index it per row. Spec rows repeat per program week; the first row seen for a
 * lift wins because a lift's increment is constant across a program's weeks.
 */
export function resolveStepIncrements(
  lifts: string[],
  specs: LiftingProgramSpecResponse[],
  defaultIncrement: number,
): Record<string, number> {
  const byLift = new Map<string, number>();
  for (const spec of specs) {
    if (!byLift.has(spec.lift)) byLift.set(spec.lift, spec.increment);
  }

  const steps: Record<string, number> = {};
  for (const lift of lifts) {
    steps[lift] = byLift.get(lift) ?? defaultIncrement;
  }
  return steps;
}

/**
 * The name a training max's `lift` reads as. A max is usually stored by lift id, so a custom
 * lift or a built-in stored that way shows its name (#1291); one stored by name keeps it.
 */
export function trainingMaxLiftName(lift: string, customLifts: readonly Pick<CustomLiftResponse, 'id' | 'name'>[]): string {
  const custom = customLifts.find((l) => l.id === lift);
  if (custom) return custom.name;
  const builtIn = builtInLiftFor(lift);
  return builtIn?.id === lift ? builtIn.name : lift;
}

/**
 * Each row's name. Stored maxes can mix a lift's spellings (#1135), so two rows can name the same
 * lift: those rows add their stored value, so neither they nor their inputs' labels read the same.
 */
export function maxRowNames(
  lifts: readonly string[],
  customLifts: readonly Pick<CustomLiftResponse, 'id' | 'name'>[],
): Record<string, string> {
  const nameOf = (lift: string) => trainingMaxLiftName(lift, customLifts);
  const names: Record<string, string> = {};
  for (const lift of lifts) {
    const name = nameOf(lift);
    names[lift] = lifts.some((other) => other !== lift && nameOf(other) === name) ? `${name} (${lift})` : name;
  }
  return names;
}

/** One row of the table as typed: the weight as text, in the max's stored unit. */
export interface MaxRow {
  value: string;
  unit: WeightUnit;
  dateUpdated: string | null;
  error: string | null;
}

/** The rows for `lifts`, filled from the stored maxes; a lift with none starts empty, in lbs. */
export function initialMaxRows(lifts: readonly string[], maxes: readonly TrainingMaxResponse[]): Record<string, MaxRow> {
  const maxMap = new Map(maxes.map((m) => [m.lift, m]));
  const rows: Record<string, MaxRow> = {};
  for (const lift of lifts) {
    const m = maxMap.get(lift);
    rows[lift] = {
      value: m ? String(m.weight) : '',
      unit: m?.unit ?? 'lbs',
      dateUpdated: m?.dateUpdated ?? null,
      error: null,
    };
  }
  return rows;
}

export const MAX_ROW_ERROR = 'Enter a positive number';

/**
 * The rows with each filled one that isn't a positive number marked, and each stored max that was
 * cleared, since a max can't be removed here; `valid` when none is.
 */
export function checkMaxRows(
  lifts: readonly string[],
  rows: Readonly<Record<string, MaxRow>>,
): { valid: boolean; rows: Record<string, MaxRow> } {
  let valid = true;
  const next = { ...rows };
  for (const lift of lifts) {
    const row = rows[lift];
    if (row === undefined) continue;
    if (row.value === '') {
      // A lift with no stored max may stay empty; a cleared stored max would be ignored by Save.
      if (row.dateUpdated !== null) {
        next[lift] = { ...row, error: MAX_ROW_ERROR };
        valid = false;
      }
      continue;
    }
    const n = Number(row.value);
    if (isNaN(n) || n <= 0) {
      next[lift] = { ...row, error: MAX_ROW_ERROR };
      valid = false;
    }
  }
  return { valid, rows: next };
}

/**
 * What Save sends: every filled row, unrounded and in its stored unit
 * (docs/standards/training-max-precision.md). Empty when there is nothing to save.
 */
export function maxesToSave(lifts: readonly string[], rows: Readonly<Record<string, MaxRow>>): UpdateTrainingMaxesRequest['maxes'] {
  return lifts.flatMap((lift) => {
    const row = rows[lift];
    if (row === undefined || row.value === '') return [];
    return [{ lift: lift as TrainingMaxResponse['lift'], weight: Number(row.value), unit: row.unit }];
  });
}

/** The rows after a save: each saved max shows as stored; the others keep what was typed. */
export function applySavedMaxes(
  lifts: readonly string[],
  rows: Readonly<Record<string, MaxRow>>,
  saved: readonly TrainingMaxResponse[],
): Record<string, MaxRow> {
  const savedMap = new Map(saved.map((m) => [m.lift, m]));
  const next = { ...rows };
  for (const lift of lifts) {
    const m = savedMap.get(lift);
    if (m) next[lift] = { value: String(m.weight), unit: m.unit, dateUpdated: m.dateUpdated, error: null };
  }
  return next;
}
