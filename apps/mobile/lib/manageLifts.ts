import type { ApiClient } from '@lifting-logbook/api-client';
import { builtInLiftFor, complexIdOf } from '@lifting-logbook/core';
import type { BarbellComplexResponse, EquipmentItem, WorkoutResponse } from '@lifting-logbook/types';
import { toCustomLiftName, type CustomLiftName } from '@lifting-logbook/view-models/logger';

import { readProgram } from './program';

/** A workout as Manage Lifts shows it: its lifts, and what names a complex or custom lift among them. */
export type WorkoutLifts = {
  program: string;
  workout: WorkoutResponse;
  complexes: BarbellComplexResponse[];
  customLifts: CustomLiftName[];
};

/**
 * Reads workout `workoutNum` of the lifter's program, or null when the program has no such
 * workout. The complexes and custom lifts only name rows, so they're read only when some row may
 * need them, and a failed read of either leaves those rows named as stored, as on the web (#1495,
 * #1807). A failed read of the workout rejects.
 */
export async function loadWorkoutLifts(client: ApiClient, workoutNum: number): Promise<WorkoutLifts | null> {
  const program = await readProgram(client);
  const workout = await client.fetchWorkout(program, workoutNum);
  if (!workout) return null;
  const lifts = workout.lifts.map((l) => l.lift);
  const [complexes, customLifts] = await Promise.all([
    lifts.some((lift) => complexIdOf(lift) !== undefined) ? client.fetchBarbellComplexes().catch(() => []) : [],
    // Deleted lifts too: these only name lifts stored by id (#1293).
    lifts.some((lift) => complexIdOf(lift) === undefined && builtInLiftFor(lift) === undefined)
      ? client.fetchCustomLifts({ includeArchived: true }).then((all) => all.map(toCustomLiftName), () => [])
      : [],
  ]);
  return { program, workout, complexes, customLifts };
}

/** What a lift picker offers: the program's lifts, and the lifter's equipment if it could be read. */
export type LiftCatalog = { catalog: string[]; owned: EquipmentItem[] | undefined };

/**
 * The lifts `program` offers to add (the catalog and the lifter's custom lifts) and the lifter's
 * equipment, which orders them (#2289). With no saved list, or when it can't be read, every lift is
 * listed as it comes, as on the web. A failed read of the lifts rejects.
 */
export async function loadLiftCatalog(client: ApiClient, program: string): Promise<LiftCatalog> {
  const [catalog, owned] = await Promise.all([
    client.fetchLiftCatalog(program),
    client.fetchEquipment().then((r) => r.equipment ?? undefined, () => undefined),
  ]);
  return { catalog, owned };
}

/** What the lifter is told after the workout was read again for a changed macrocycle. */
export const WORKOUT_CHANGED_MESSAGE =
  'This workout changed since it was opened, so nothing was saved. It’s been read again: check it and try again.';
