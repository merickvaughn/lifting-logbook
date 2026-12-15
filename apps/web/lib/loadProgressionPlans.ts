import 'server-only';

import {
  currentMaxLookup,
  lookupByLift,
  lookupLift,
  resolveProgression,
  storedLiftProgression,
} from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse, TrainingMaxResponse, WorkoutResponse } from '@lifting-logbook/types';
import { getUserSettings } from '@/lib/active-program';
import { fetchAllLiftMetadata, fetchCustomLifts } from '@/lib/api';
import type { WorkoutPlanCaller } from '@/lib/loadWorkoutPlan';
import { getUserToday } from '@/lib/userToday';
import type { ProgressionPlan } from '@lifting-logbook/view-models';
import { effectiveDateOf } from '@/lib/workoutStatus';

/**
 * Each of a workout's lifts' progression plan (#1211), index-aligned with `workout.lifts`. The
 * logger, the detail page and the timer all plan from it, so they agree (#1249); `caller` names
 * the page in the console lines. `customLifts` reads the lifter's own lifts, called only when the
 * settings are; the detail page and the timer pass the one bounded read they already share. That
 * read resolves `[]` when it fails or runs out its budget, so there every lift resolves as a
 * built-in rather than the whole settings read failing, as it does on the logger: the two differ
 * only for a custom lift named like a catalog one, and only while `/lifts/custom` is down or slow. A lift's type, range and increment resolve from its spec row, then its own
 * value, the lifter's default and the catalog's (`resolveProgression`), finding its own value with
 * `lookupByLift` as `updateMaxes` does. The lifter's settings are read only when some lift's row
 * names no type. A `double` lift plans from its last session, which the workout carries on each
 * lift (`WorkoutLiftResponse.lastSession`, #1252), so planning one reads nothing more; without
 * one it plans as right after a bump. `liftMetadata` reads the lifter's lift settings, also only
 * when needed; the logger passes the read it shares with the how-to links (#2293).
 *
 * In a workout dated before today, a lift with no spec row that it logged keeps its logged sets as
 * they are, with no plan and no reads for it, so a finished workout stays read-only. Today's, or a
 * later one, still plans the sets the lift has left.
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
  const date = effectiveDateOf(workout);
  const loggedOffProgram = workout.lifts.map((wl, i) => !liftSpecs[i] && !wl.planned && wl.sets.length > 0);
  const past = loggedOffProgram.some(Boolean) && date.slice(0, 10) < (await getUserToday());
  const plans = workout.lifts.flatMap((wl, i) => (past && loggedOffProgram[i] ? [] : [{ wl, spec: liftSpecs[i] }]));

  const needsSettings = plans.some(({ spec }) => !spec?.progression);
  const settings = needsSettings
    ? await Promise.all([getUserSettings(), customLifts(), liftMetadata()]).then(
        ([user, customLifts, metas]) => ({ user, customLifts, metaFor: lookupByLift(metas.map((m) => [m.lift, m] as const)) }),
        // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/page.test.tsx
        (err: unknown) => {
          console.error(`${PAGE} progression settings read failed, planning each lift by its row and the catalog`, err);
          return null;
        },
      )
    : null;

  const lifts = plans.map(({ wl, spec }) => {
    // A custom lift named like a catalog one means the custom lift, which has no catalog default.
    const { builtIn, custom } = lookupLift(wl.lift, settings?.customLifts ?? []);
    const meta = settings?.metaFor(wl.lift);
    const { type, repsLow, repsHigh, increment } = resolveProgression(
      spec,
      meta && storedLiftProgression(meta),
      settings?.user.defaultProgression,
      custom ? undefined : builtIn,
      settings?.user.defaultWeightIncrement,
    );
    return { wl, spec, rule: { type, repsLow, repsHigh, increment } };
  });

  const maxFor = currentMaxLookup(maxes);
  const byLift = new Map(
    lifts.map(({ wl, rule }) => {
      const lastSession = rule.type === 'double' ? wl.lastSession : undefined;
      const maxDate = maxFor(wl.lift)?.dateUpdated;
      const plan: ProgressionPlan = { rule, ...(maxDate !== undefined && { maxDate }), ...(lastSession && { lastSession }) };
      return [wl, plan] as const;
    }),
  );
  return workout.lifts.map((wl) => byLift.get(wl));
}
