import { PRESET_BASE_SPECS, builtInComplexFor, complexIdOf } from '@lifting-logbook/core';

export type DiscoveryMethod = 'estimate' | 'test' | 'manual' | 'tm' | 'import';

/**
 * Methods that capture a single weight per lift with no reps: `manual` (an
 * entered 1RM), `tm` (an entered training max), and `import` (training maxes
 * loaded from a CSV). The estimate/test methods capture a full weight × reps
 * set. Centralized so the no-reps taxonomy lives in one place — the parent flow
 * (advance gate) and the entry steps must agree on which methods skip reps.
 * `import` never renders StepLifts, but the advance gate still uses this to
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
export function getSeedLifts(
  spec: ReadonlyArray<{ lift: string }> | undefined,
): LiftRow[] {
  if (!spec || spec.length === 0) return [];
  const lifts = spec.flatMap((row) => {
    const id = complexIdOf(row.lift);
    if (id === undefined) return [row.lift];
    return builtInComplexFor(id)?.components.map((c) => c.lift) ?? [];
  });
  return [...new Set(lifts)].map((lift) => ({
    lift,
    weight: '',
    reps: '',
  }));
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
