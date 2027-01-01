import {
  PRESET_BASE_SPECS,
  builtInComplexFor,
  complexIdOf,
  estimateOneRepMax,
  floorToIncrement,
  trainingMaxFromOneRepMax,
} from '@lifting-logbook/core';

import { PROGRAMS, type Experience } from './programs';

/**
 * Onboarding's rules and words, shared by the web's Get Started flow and the phone's (#3204): how
 * the lifter finds their maxes, the lifts a program seeds, the maxes each method yields, and what
 * each step says. Moved from `apps/web/app/(authed)/onboarding/lib.ts` and the flow's steps; the
 * screens only draw what this returns.
 */

export type DiscoveryMethod = 'estimate' | 'test' | 'manual' | 'tm' | 'import';

/** The methods on the first step, in order, with what each says. */
export const METHOD_OPTIONS: readonly { id: DiscoveryMethod; title: string; description: string }[] = [
  {
    id: 'estimate',
    title: 'Estimate from a recent lift',
    description:
      'Enter a recent set (weight × reps) and we’ll calculate your 1RM with the Brzycki formula.',
  },
  {
    id: 'test',
    title: 'Run a Test Week',
    description:
      'Spend a week working up to heavy singles in each lift. Best accuracy for experienced lifters.',
  },
  {
    id: 'manual',
    title: 'Enter manually',
    description:
      'You already know your 1RMs. Enter them directly and we’ll set training maxes at 90%.',
  },
  {
    id: 'tm',
    title: 'Enter training maxes',
    description:
      'You already train off fixed training maxes. Enter them directly — we’ll use them as-is, no 90% adjustment.',
  },
  {
    id: 'import',
    title: 'Import from a file',
    description:
      'Upload a training-maxes CSV (exported from a spreadsheet or another app) and we’ll fill these in for you.',
  },
];

/**
 * Methods that capture a single weight per lift with no reps: `manual` (an
 * entered 1RM), `tm` (an entered training max), and `import` (training maxes
 * loaded from a CSV). The estimate/test methods capture a full weight × reps
 * set. Centralized so the no-reps taxonomy lives in one place — the parent flow
 * (advance gate) and the entry steps must agree on which methods skip reps.
 * `import` never renders the lifts step, but the advance gate still uses this to
 * require only a weight per row once the file has pre-filled them.
 */
export function isWeightOnly(method: DiscoveryMethod): boolean {
  return method === 'manual' || method === 'tm' || method === 'import';
}

/**
 * Methods whose entered/imported weight *is* the training max and is persisted
 * as-is, with no 90%-of-1RM derivation: `tm` (typed directly) and `import`
 * (loaded from a training-maxes CSV). `estimate`/`test`/`manual` instead yield
 * a 1RM from which the training max is derived at 90%. Distinct from
 * {@link isWeightOnly}: `manual` is weight-only but is a 1RM, not a training max.
 */
export function valuesAreTrainingMax(method: DiscoveryMethod): boolean {
  return method === 'tm' || method === 'import';
}

/** A single lift the user is entering a max for during onboarding. */
export type LiftRow = { lift: string; weight: string; reps: string };

/**
 * Lifts seeded into the "Enter Lifts" step for a zero-config user. These are
 * canonical catalog names (see LIFT_NAMES in @lifting-logbook/types) so the
 * entered maxes map directly to valid lifts when persisted. Note: the squat
 * row uses the catalog name 'Squat' (previously displayed as 'Back Squat').
 */
export const DEFAULT_LIFTS = ['Bench Press', 'Squat', 'Deadlift'] as const;

/**
 * Derives the ordered, deduplicated lift list for a program from its
 * PRESET_BASE_SPECS entry and returns ready-to-use LiftRow seeds.
 * Returns an empty array when the program has no spec (graceful fallback for
 * unmapped programs — the lifts panel stays empty and the user adds manually).
 * A built-in complex row (`complex:<id>`, #1818) seeds its component lifts: a complex is planned
 * from their maxes and has none of its own.
 */
export function getSeedLifts(spec: ReadonlyArray<{ lift: string }> | undefined): LiftRow[] {
  if (!spec || spec.length === 0) return [];
  const lifts = spec.flatMap((row) => {
    const id = complexIdOf(row.lift);
    if (id === undefined) return [row.lift];
    return builtInComplexFor(id)?.components.map((c) => c.lift) ?? [];
  });
  return [...new Set(lifts)].map((lift) => ({ lift, weight: '', reps: '' }));
}

/**
 * Looks up a program ID in PRESET_BASE_SPECS and returns LiftRow seeds.
 * Centralises the lookup so callers don't need to import PRESET_BASE_SPECS.
 * Returns [] when programId is falsy or the program has no spec entry.
 */
export function getSeedLiftsByProgramId(programId: string | null | undefined): LiftRow[] {
  if (!programId) return [];
  return getSeedLifts(PRESET_BASE_SPECS[programId]);
}

/** The program step opens on the first tier with a program to pick, not an empty one (#1859). */
export const FIRST_TIER: Experience =
  (['beginner', 'intermediate', 'advanced'] as const).find((tier) =>
    PROGRAMS.some((p) => p.experience === tier && p.available),
  ) ?? 'beginner';

/** Whether a program can be started from onboarding: a built-in one that is available. */
export function isStartableProgram(programId: string): boolean {
  return PROGRAMS.some((p) => p.id === programId && p.available);
}

/** A dumbbell lift's weight is one dumbbell's, and its input says so (#1859). */
export const isDumbbell = (lift: string) => /\b(dumbbells?|db)\b/i.test(lift);

/** What the lifts step asks for, by method. */
export function liftsStepHint(method: DiscoveryMethod): string {
  if (method === 'tm') return 'Enter your current training max for each lift.';
  if (method === 'manual') return 'Enter your current 1-rep max for each lift.';
  return 'Enter a recent heavy set (weight × reps) for each lift.';
}

/** Whether every row has what its method needs: a weight, and reps unless the method has none. */
export function canAdvanceFromLifts(lifts: readonly LiftRow[], method: DiscoveryMethod): boolean {
  const weightOnly = isWeightOnly(method);
  return (
    lifts.length > 0 &&
    lifts.every((row) => Number(row.weight) > 0 && (weightOnly || Number(row.reps) > 0))
  );
}

/** A lift removed on the lifts step, with its place, so the lifter can undo the removal (#3322). */
export type RemovedLift = { row: LiftRow; index: number };

/** The rows without `lift`, and what Undo needs to put it back; `removed` is null if it isn't there. */
export function removeLiftRow(
  rows: readonly LiftRow[],
  lift: string,
): { rows: LiftRow[]; removed: RemovedLift | null } {
  const index = rows.findIndex((row) => row.lift === lift);
  const row = rows[index];
  if (!row) return { rows: [...rows], removed: null };
  return { rows: rows.filter((_, i) => i !== index), removed: { row, index } };
}

/** The rows with a removed lift back in its place, with its entries; unchanged if it is back already. */
export function restoreLiftRow(rows: readonly LiftRow[], removed: RemovedLift): LiftRow[] {
  if (rows.some((row) => row.lift === removed.row.lift)) return [...rows];
  const at = Math.min(removed.index, rows.length);
  return [...rows.slice(0, at), removed.row, ...rows.slice(at)];
}

/** Above these, an entry is far outside what a lifter enters, most likely a typing slip (#3322). */
export const IMPLAUSIBLE_WEIGHT_LB = 1000;
export const IMPLAUSIBLE_REPS = 30;

/**
 * A note asking the lifter to check an entry far outside a plausible range, or null. It never
 * blocks Next: the number may be right, and the lifter decides.
 */
export function implausibleEntryNote(row: LiftRow, method: DiscoveryMethod): string | null {
  const weight = Number(row.weight);
  if (weight > IMPLAUSIBLE_WEIGHT_LB) {
    return `Check this weight: ${row.weight} lb is more than almost anyone lifts.`;
  }
  if (!isWeightOnly(method) && Number(row.reps) > IMPLAUSIBLE_REPS) {
    return `Check these reps: ${row.reps} is too many to estimate a max from.`;
  }
  return null;
}

/** A lift's maxes on the confirm step. `oneRm` is null when the method has no 1RM (`tm`, `import`). */
export type ComputedMax = { lift: string; oneRm: number | null; trainingMax: number };

/**
 * Each row resolves to a 1RM (for display) and the training max actually
 * persisted. `estimate`/`test` estimate the 1RM from a set; `manual` takes the
 * entered 1RM; all three derive the TM at 90%. `tm`/`import` skip that
 * derivation — the entered/imported value *is* the training max, so `oneRm` is
 * N/A (null): there is no 1RM to show, and the null forces every read site to
 * handle the absence.
 */
export function computeMaxes(lifts: readonly LiftRow[], method: DiscoveryMethod): ComputedMax[] {
  return lifts.map((row) => {
    const w = Number(row.weight);
    const r = Number(row.reps);
    if (valuesAreTrainingMax(method)) return { lift: row.lift, oneRm: null, trainingMax: w };
    const oneRm = method === 'manual' ? floorToIncrement(w) : estimateOneRepMax(w, r);
    return { lift: row.lift, oneRm, trainingMax: trainingMaxFromOneRepMax(oneRm) };
  });
}

/** The maxes Start My Program saves: every lift with a training max, as shown on the confirm step. */
export function maxesToSave(maxes: readonly ComputedMax[]): { lift: string; trainingMax: number }[] {
  return maxes.filter((m) => m.trainingMax > 0).map((m) => ({ lift: m.lift, trainingMax: m.trainingMax }));
}

/**
 * The confirm step's hint: where the 1-rep max came from, and the training max (TM) and its
 * rounding, which the rows abbreviate (#1859).
 */
export function confirmHint(method: DiscoveryMethod): string {
  if (valuesAreTrainingMax(method)) return "Training maxes (TM) as entered — we'll use these as-is.";
  const source =
    method === 'manual'
      ? 'The 1-rep maxes you entered, rounded down to the nearest 2.5 lb.'
      : 'Estimated 1-rep maxes from the sets you entered, rounded down to the nearest 2.5 lb.';
  return `${source} Each training max (TM) is 90% of the 1RM, rounded down to the nearest 2.5 lb.`;
}

/** A confirm row's value: "TM 225 lb" for a direct TM, else "250 lb" with "(TM 225 lb)" beside it. */
export function confirmRowValue(max: ComputedMax, method: DiscoveryMethod): { value: string; tm: string | null } {
  if (valuesAreTrainingMax(method)) {
    return { value: max.trainingMax > 0 ? `TM ${max.trainingMax} lb` : '—', tm: null };
  }
  if (!(max.oneRm != null && max.oneRm > 0)) return { value: '—', tm: null };
  return { value: `${max.oneRm} lb`, tm: `(TM ${max.trainingMax} lb)` };
}
