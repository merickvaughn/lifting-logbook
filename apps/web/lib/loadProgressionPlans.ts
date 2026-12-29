import 'server-only';

import type { LiftingProgramSpecResponse, TrainingMaxResponse, WorkoutResponse } from '@lifting-logbook/types';
import { getUserSettings } from '@/lib/active-program';
import { fetchAllLiftMetadata, fetchCustomLifts } from '@/lib/api';
import type { WorkoutPlanCaller } from '@/lib/loadWorkoutPlan';
import { getUserToday } from '@/lib/userToday';
import {
  liftsToPlan,
  liftsToPlanReadToday,
  needsProgressionSettings,
  progressionPlans,
  type ProgressionPlan,
} from '@lifting-logbook/view-models';

/**
 * Each of a workout's lifts' progression plan (#1211), index-aligned with `workout.lifts`. The
 * logger, the detail page and the timer all plan from it, so they agree (#1249); `caller` names
 * the page in the console lines. The rule is `progressionPlans` in `packages/view-models`, which
 * the mobile logger plans by too (#3054); this makes its reads. `customLifts` reads the lifter's
 * own lifts, called only when the settings are; the detail page and the timer pass the one bounded
 * read they already share. That read resolves `[]` when it fails or runs out its budget, so there
 * every lift resolves as a built-in rather than the whole settings read failing, as it does on the
 * logger: the two differ only for a custom lift named like a catalog one, and only while
 * `/lifts/custom` is down or slow. The lifter's settings are read only when some lift's row names
 * no type. `liftMetadata` reads the lifter's lift settings, also only when needed; the logger
 * passes the read it shares with the how-to links (#2293). The lifter's day is read only when some
 * lift with no spec row is logged (`liftsToPlan`).
 *
 * The settings read fails on its own and says so in the console: without it a lift resolves from
 * its row and the catalog.
 */
export async function loadProgressionPlans(
  workout: Pick<WorkoutResponse, 'lifts' | 'date' | 'overrideDate'>,
  liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[],
  maxes: readonly Pick<TrainingMaxResponse, 'lift' | 'weight' | 'dateUpdated'>[],
  caller: WorkoutPlanCaller | 'WorkoutLoggingPage',
  customLifts: () => ReturnType<typeof fetchCustomLifts> = fetchCustomLifts,
  liftMetadata: () => ReturnType<typeof fetchAllLiftMetadata> = fetchAllLiftMetadata,
): Promise<(ProgressionPlan | undefined)[]> {
  const PAGE = `[${caller}]`;
  const today = liftsToPlanReadToday(workout, liftSpecs) ? await getUserToday() : null;
  const toPlan = liftsToPlan(workout, liftSpecs, today);

  const settings = needsProgressionSettings(toPlan, liftSpecs)
    ? await Promise.all([getUserSettings(), customLifts(), liftMetadata()]).then(
        ([user, customLifts, liftMetadata]) => ({ user, customLifts, liftMetadata }),
        // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/page.test.tsx
        (err: unknown) => {
          console.error(`${PAGE} progression settings read failed, planning each lift by its row and the catalog`, err);
          return null;
        },
      )
    : null;

  return progressionPlans(workout, liftSpecs, maxes, toPlan, settings);
}
