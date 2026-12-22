import 'server-only';

import { builtInLiftFor, complexIdOf, convertWeight, isBodyweightLift, lookupLift } from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import { FOCUS_PLACEMENTS, FOCUS_PROGRESSION_TYPES, FOCUS_STYLES } from '@lifting-logbook/types/values';
import type {
  BarbellComplexResponse,
  FocusDayPlanResponse,
  LiftModificationsByLiftResponse,
  WeightUnit,
  WorkoutResponse,
} from '@lifting-logbook/types';
import {
  fetchBarbellComplexes,
  fetchCustomLifts,
  fetchFocusPlan,
  fetchBodyWeights,
  fetchLiftModificationsByLift,
  fetchProgramSpec,
  fetchTrainingMaxes,
  fetchWorkout,
} from '@/lib/api';
import { liftListing, toCustomLiftName, type CustomLiftName } from '@/lib/liftNames';
import { getPreferredUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import { CUSTOM_LIFTS_TIMEOUT_MS, toTimerLiftPlans } from '@/lib/timerPlan';
import { withTimeout } from '@/lib/with-timeout';
import { loadProgressionPlans } from '@/lib/loadProgressionPlans';
import { buildLiftDetails, liftSpecsForWorkout, programDayNumber, type WorkoutLiftDetail } from '@lifting-logbook/view-models';
import { sessionDateOf, statusOf } from '@/lib/workoutStatus';
import type { WorkoutStatus } from '@/lib/workoutStatus';

type CustomLifts = Promise<Awaited<ReturnType<typeof fetchCustomLifts>>>;

/**
 * Which route asked for the plan.
 *
 * Threaded into the two custom-lift degradation log lines. `apps/web` has no
 * structured server logger and no `trace_id` on its console output, so the
 * message prefix is the only field carrying provenance — and the two routes
 * degrade very differently: the detail page loses a dock's rest-duration
 * accuracy, while the timer page is a lifter standing in the gym. Before #984
 * each page owned its own copy of these lines and named itself; the shared
 * loader has to be told.
 */
export type WorkoutPlanCaller = 'WorkoutDetailPage' | 'WorkoutTimerPage';

/**
 * Everything the workout-detail and timer pages derive from one workout.
 *
 * The two routes are halves of one session — the dock on the detail page and the
 * dial on the timer page count down the *same* plan — so the plan is computed in
 * exactly one place (issue #984). Before this, each page carried its own copy of
 * the same ~30-line fetch-and-compute block, with a comment asking them to stay
 * identical; now they cannot drift because there is nothing to keep in step.
 */
export interface WorkoutPlan {
  workout: WorkoutResponse;
  unit: WeightUnit;
  status: WorkoutStatus;
  /**
   * The day the workout falls on (`sessionDateOf`): the day its sets were logged, else the
   * reschedule override when there is one, else its planned day. Carried here so the page
   * doesn't recompute it.
   */
  sessionDate: string;
  /** The day of the program (`programDayNumber`); absent for a workout with no program day (#1848). */
  dayNumber?: number;
  /**
   * One entry per `workout.lifts` entry, in order — position is a lift's
   * identity for the timer (ADR-035 Amendment 4), so nothing here filters.
   */
  liftDetails: WorkoutLiftDetail[];
  /**
   * The timer's plan, with each lift classified. Deferred behind a call: the
   * custom-lift fetch that classification needs is started before the load-
   * bearing fetches but only *awaited* here, so a page that decides not to
   * mount the timer (a completed workout — most detail-page views) never puts
   * that round-trip on its critical path for classification. The slow-fetch
   * budget arms on first call, here or in the progression read (which waits on it
   * only when a lift's row names no type, #1249), so a page cannot log a
   * degradation it never experienced, and never waits past the budget.
   *
   * `focus` is the day's focus work from {@link loadFocusPlan}, or `null` for none;
   * its lifts join the plan in placement order (#1060). It may be passed still in
   * flight, so the custom-lift budget and the focus fetch run side by side.
   */
  timerLifts: (
    focus: FocusDayPlanResponse | null | Promise<FocusDayPlanResponse | null>,
  ) => Promise<TimerLiftPlan[]>;
  /**
   * The lifter's custom lifts, so a page can show a lift stored under a custom lift's id by its
   * name (#1780). Read only when some lift isn't a reserved name, which a custom lift's id never
   * is, so a page of reserved names waits for nothing; empty then, or when the read fails or is
   * slow.
   */
  customLifts: Awaited<CustomLifts>;
}

/** Which route asked for the day's focus work. */
export type FocusPlanCaller = WorkoutPlanCaller | 'WorkoutLoggingPage';

/** The day's focus work, or `null`: none active, or the fetch `failed`. */
export interface FocusPlanResult {
  plan: FocusDayPlanResponse | null;
  failed: boolean;
}

/**
 * How long the workout pages wait for the day's focus plan before showing planned lifts
 * only. A latency budget, like {@link CUSTOM_LIFTS_TIMEOUT_MS}: focus work is optional on
 * all three pages, and the logging and timer pages are opened mid-session. Longer than
 * that one because the API plans the day on this request rather than reading a list.
 */
export const FOCUS_PLAN_TIMEOUT_MS = 3000;

/**
 * Whether every value the pages switch on is one this build knows. The API ships before
 * the web, so a newer placement or progression would otherwise throw while rendering
 * (`workoutOrder`, `describePrescription`) instead of falling back.
 */
function isKnownShape(plan: FocusDayPlanResponse): boolean {
  return (
    FOCUS_PLACEMENTS.includes(plan.dayState.placement) &&
    plan.groups.every((group) =>
      group.items.every(({ prescription }) =>
        prescription.progression === 'style' ?
          FOCUS_STYLES.includes(prescription.style)
        : FOCUS_PROGRESSION_TYPES.includes(prescription.progression),
      ),
    )
  );
}

/**
 * Loads one workout's focus work for the user's calendar day (`getUserToday`, #1072).
 *
 * Shared by the details, timer and logging pages so all three list the same focus lifts
 * in the same order. A failed, slow or unrecognised plan is not fatal: the caller falls
 * back to the planned lifts, and the details page says so. A plan with no active focus
 * block reads as `null`.
 *
 * `date` is the workout's own date (`sessionDateOf`), which its sets are logged at: a 5/3/1 wave
 * lift plans the week of the wave that date falls in, the week its sets count in (#2581).
 */
export async function loadFocusPlan(
  program: string,
  workoutNum: number,
  caller: FocusPlanCaller,
  date: string,
): Promise<FocusPlanResult> {
  const failed: FocusPlanResult = { plan: null, failed: true };
  const today = await getUserToday();
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  const loaded = fetchFocusPlan(program, workoutNum, today, date).then(
    (plan): FocusPlanResult => {
      if (!isKnownShape(plan)) {
        console.error(`[${caller}] focus plan has a placement or progression this build doesn’t know, showing planned lifts only`);
        return failed;
      }
      return { plan: plan.groups.length > 0 ? plan : null, failed: false };
    },
    (err: unknown): FocusPlanResult => {
      console.error(`[${caller}] focus plan fetch failed, showing planned lifts only`, err);
      return failed;
    },
  );
  return withTimeout(loaded, FOCUS_PLAN_TIMEOUT_MS, failed, () =>
    console.warn(`[${caller}] focus plan fetch slow, showing planned lifts only`),
  );
}

/**
 * How long the logger waits for its lifts' modifications. Past it the page opens without them and
 * the browser asks, so a slow read delays the toggles, not the sets.
 */
export const LIFT_MODIFICATIONS_TIMEOUT_MS = 1500;

/**
 * Every modification of `lifts`, by lift name, for the logger to open with (#2484). `null` when the
 * read failed or ran slow: the logger then reads them itself.
 */
export async function loadLiftModifications(
  lifts: readonly string[],
): Promise<LiftModificationsByLiftResponse | null> {
  const names = [...new Set(lifts)].filter((lift) => complexIdOf(lift) === undefined);
  if (names.length === 0) return {};
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  const read = fetchLiftModificationsByLift(names).catch((err: unknown) => {
    console.error('[WorkoutLoggingPage] modifications fetch failed, the logger asks for them', err);
    return null;
  });
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  return withTimeout<LiftModificationsByLiftResponse | null>(read, LIFT_MODIFICATIONS_TIMEOUT_MS, null, () =>
    console.warn('[WorkoutLoggingPage] modifications fetch slow, the logger asks for them'),
  );
}

/**
 * The lifter's complexes, read only when one of `slots` names one (#1495), so a page with none
 * costs no request. A failed read leaves each complex slot unplanned, named as unknown.
 */
export async function loadComplexes(
  slots: readonly { lift: string }[],
  caller: FocusPlanCaller | 'MacrocycleDashboardPage' | 'MacrocycleProgramPage' | 'ManageLiftsPage',
): Promise<BarbellComplexResponse[]> {
  if (!slots.some((l) => complexIdOf(l.lift) !== undefined)) return [];
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  return fetchBarbellComplexes().catch((err: unknown) => {
    console.error(`[${caller}] complexes fetch failed, leaving complex slots unplanned`, err);
    return [];
  });
}

/**
 * The lifter's custom lifts, by id and name, for a page that names program rows without a workout
 * plan (#1807): a row can store a custom lift's id (#1291). Read only when some lift is neither a
 * catalog spelling, which a custom lift's id never is, nor a complex slot, so a page of catalog
 * lifts costs no request. The read only names lifts, so it is bounded like the plan's: failed or
 * slow, a custom lift shows by its id.
 */
export async function loadCustomLiftNames(
  lifts: readonly string[],
  caller: 'ManageLiftsPage' | 'EditLiftPage' | 'LiftPickerPage' | 'PageTitle',
): Promise<CustomLiftName[]> {
  const mayBeCustomId = (lift: string) => complexIdOf(lift) === undefined && builtInLiftFor(lift) === undefined;
  if (!lifts.some(mayBeCustomId)) return [];
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  return (await readCustomLiftNames(caller)) ?? [];
}

/**
 * A lift's name for a page title (#2523), as its page's heading shows it. A catalog lift costs no
 * request; a lift that may be a custom one's id reads the custom lifts, and shows its id if that
 * read fails.
 */
export async function liftTitleName(lift: string): Promise<string> {
  return liftListing([lift], await loadCustomLiftNames([lift], 'PageTitle'))(lift);
}

/**
 * Every custom lift's id and name, bounded the same way, or `null` when the read failed or ran
 * slow. For the lift's settings page (#2293), which must know a custom lift named like a catalog
 * one from the catalog's, and that the read failed, before it writes to the lift's other rows.
 */
export async function readCustomLiftNames(
  caller: 'ManageLiftsPage' | 'EditLiftPage' | 'LiftPickerPage' | 'PageTitle',
): Promise<CustomLiftName[] | null> {
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  // Deleted lifts too: these only name lifts stored by id (#1293).
  const read = fetchCustomLifts({ includeArchived: true }).catch((err: unknown) => {
    console.error(`[${caller}] custom lifts fetch failed, showing custom lifts by id`, err);
    return null;
  });
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  const customLifts = await withTimeout<Awaited<CustomLifts> | null>(read, CUSTOM_LIFTS_TIMEOUT_MS, null, () =>
    console.warn(`[${caller}] custom lifts fetch slow, showing custom lifts by id`),
  );
  // Only the id and name, which is all naming needs and all that crosses to a client component.
  return customLifts?.map(toCustomLiftName) ?? null;
}

/**
 * `planned` with each bodyweight lift carrying the day's body weight (lbs), so its sets show as
 * added weight (#1326). Shared by this loader and the logger page, which builds the timer's plan
 * from its own reads (#2709), so a run started on either page counts down the same plan.
 */
export function withBodyweights(
  planned: readonly WorkoutLiftDetail[],
  customLifts: Awaited<CustomLifts>,
  bodyWeight: number | null,
): WorkoutLiftDetail[] {
  return planned.map((d) => (isBodyweightLift(d.lift, customLifts) ? { ...d, bodyweight: { bodyWeight } } : d));
}

/**
 * Loads a workout and its plan, or `null` when the workout does not exist.
 *
 * `notFound()` / `redirect()` are the page's call, not this loader's — keeping
 * `next/navigation` out of here is what lets the loader be tested as a plain
 * function.
 */
export async function loadWorkoutPlan(
  program: string,
  workoutNum: number,
  caller: WorkoutPlanCaller,
): Promise<WorkoutPlan | null> {
  // Bounded and caught, unlike its four siblings: this one only enriches the
  // accessory classification of the user's *own* lifts, and tells a custom lift
  // from a catalog one when resolving a progression (#1249), so neither a failure nor
  // a slow response may take down — or hold up — a timer the lifter is standing
  // in the gym waiting on. The other four are load-bearing and keep their
  // fail-fast behavior.
  //
  // The fetch starts here so it overlaps the load-bearing four, but the *budget*
  // is armed only inside `boundedCustomLifts()` below. `withTimeout` calls
  // `setTimeout` synchronously in its executor, so arming it here would start a
  // 1500 ms timer on every call — including the three paths that never consume
  // the result (`notFound()`, the timer route's `redirect()`, and a completed or
  // skipped detail view, which is *most* detail-page traffic). A slow
  // `/lifts/custom` would then log "slow, classifying built-ins only" on the
  // app's most-visited route, asserting a degradation that never reached a
  // rendered output.
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  // Deleted lifts too, so a planned one keeps its name and classification (#1293).
  const customLiftsPromise = fetchCustomLifts({ includeArchived: true }).catch((err: unknown) => {
    console.error(`[${caller}] custom lifts fetch failed, classifying built-ins only and showing custom lifts by id`, err);
    return [];
  });

  // The timeout is separate from the api-client's own `AbortSignal.timeout(30s)`:
  // that is a failure bound, and 30s of blocked first paint for an optional
  // enrichment is not a useful outcome. `onTimeout` logs distinctly so "slow"
  // and "down" stay tellable apart in the logs. Memoized so a second
  // `timerLifts()` call cannot arm a second budget. The progression read below
  // calls it too when a lift's row names no type (#1249); that read does wait
  // on it, so the page has then experienced whatever it logs.
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  let bounded: CustomLifts | undefined;
  const boundedCustomLifts = (): CustomLifts =>
    (bounded ??= withTimeout(
      customLiftsPromise,
      CUSTOM_LIFTS_TIMEOUT_MS,
      [],
      () => console.warn(`[${caller}] custom lifts fetch slow, classifying built-ins only and showing custom lifts by id`),
    ));

  const [workout, specs, maxes, unit, today] = await Promise.all([
    fetchWorkout(program, workoutNum),
    fetchProgramSpec(program),
    fetchTrainingMaxes(program),
    getPreferredUnit(),
    getUserToday(),
  ]);

  if (!workout) return null;

  const sessionDate = sessionDateOf(workout);
  // The weigh-in for the workout's own date: "latest" is the latest date, so a past workout's
  // would never be it once a later one exists. Started here so it runs alongside the progression
  // and complex reads below, not after them.
  // fallback-covered-by: apps/web/lib/__tests__/loadWorkoutPlan.test.ts
  const dayBodyWeightPromise = fetchBodyWeights({ from: sessionDate, to: sessionDate })
    .then((entries) => entries[0] ?? null)
    .catch((err: unknown) => {
      console.error(`[${caller}] body weight fetch failed, bodyweight lifts show no added weight`, err);
      return null;
    });

  // Each lift plans by its progression type, as on the logger, so the two agree (#1249). A
  // failed read inside plans the lift by its row and logs it under this page's name. Only a lift
  // whose row names no type reads the settings, and with them the custom lifts: through the same
  // bounded read the timer classifies with, so the page makes one request and never waits past
  // the budget for it.
  const [progressions, complexes] = await Promise.all([
    loadProgressionPlans(workout, liftSpecsForWorkout(workout, specs), maxes, caller, boundedCustomLifts),
    loadComplexes(workout.lifts, caller),
  ]);
  const planned = buildLiftDetails(workout, specs, maxes, progressions, complexes, unit);

  // A bodyweight lift's max is total load, so both pages show its sets as added weight, as the
  // logger does (#1326). Only a reserved name always means the built-in; any other name can be
  // overridden by a same-named custom lift's own flag, as `lookupLift` resolves it, so the custom
  // lifts are awaited unless every lift is reserved. The probe's `custom` comes back undefined
  // for a reserved name and defined for any other.
  const needsCustom = planned.some((d) => lookupLift(d.lift, [{ name: d.lift }]).custom !== undefined);
  const [customLifts, dayBodyWeight] = await Promise.all([
    needsCustom ? boundedCustomLifts() : Promise.resolve([]),
    dayBodyWeightPromise,
  ]);
  const bodyWeight = dayBodyWeight ? convertWeight(dayBodyWeight.weight, dayBodyWeight.unit, 'lbs') : null;
  const liftDetails = withBodyweights(planned, customLifts, bodyWeight);

  // Which day of the program this is, as the logger and the overview name it (#1848).
  const dayNumber = typeof workout.offset === 'number' ? programDayNumber(specs, workout.offset) : undefined;
  return {
    workout,
    ...(dayNumber !== undefined && { dayNumber }),
    unit,
    status: statusOf(workout, today),
    sessionDate,
    liftDetails,
    timerLifts: async (focus) => {
      const [customLifts, focusPlan] = await Promise.all([boundedCustomLifts(), focus]);
      return toTimerLiftPlans(liftDetails, unit, customLifts, focusPlan);
    },
    customLifts,
  };
}
