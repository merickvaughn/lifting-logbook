import { isBodyweightLift, lookupLift } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  SetResponse,
  WeightUnit,
  WorkoutLiftResponse,
} from '@lifting-logbook/types';
import { groupIntervalRounds, liftSets, planLift, type ProgressionPlan } from '../workoutPlan';
import { workRestPrefill } from './timedGroups';
import type { LoggedSet, WarmUpSetData, WorkingSetData } from './types';

// A lift as the workout logger shows it (#3054): its warm-ups and working sets, each planned set
// matched with the set logged under its number. Moved from apps/web's logger page, so the web and
// mobile loggers plan and match sets the same way (ADR-050 decision 6).

/**
 * Hard-coded warm-up implement names for bodyweight-component exercises, by catalog id, so
 * every name a lift goes by gets one ("Dips" and "Dip", "Pull-up" and Leangains' "Weighted
 * Pull-ups").
 * Follow-on: make these configurable per exercise (see proposal open questions).
 */
const WARMUP_IMPLEMENT: Record<string, string> = {
  'chin-up': 'lat pulldown',
  'pull-up': 'lat pulldown',
  'dip': 'dips (unweighted)',
};

/**
 * The bodyweight-component lift `liftName` names, if it is one. A built-in is found by any of
 * its names: a slot name, catalog name or id, or a preset's alias such as "Weighted Pull-ups"
 * (issue #1015). A same-named custom lift's own flag wins over a non-reserved built-in name, as
 * `lookupLift` resolves it (ADR-036, #1319).
 */
export function bodyweightLift(
  liftName: string,
  customLifts: readonly CustomLiftResponse[],
): { implement: string | undefined } | undefined {
  if (!isBodyweightLift(liftName, customLifts)) return undefined;
  const { builtIn } = lookupLift(liftName, customLifts);
  // A custom lift sharing a built-in's name keeps that built-in's warm-up implement.
  return { implement: builtIn && WARMUP_IMPLEMENT[builtIn.id] };
}

/**
 * A set the workout returns as logged, as the logger holds it. Each brings its own record id and
 * notes (issue #978), so the logger needn't fetch the macrocycle's lift records to find them.
 */
export function toLoggedSet(s: SetResponse): LoggedSet {
  return {
    id: s.id,
    weight: s.weight,
    reps: s.reps,
    notes: s.notes,
    ...(s.modifications && { modifications: s.modifications }),
    ...(s.holdsMax && { holdsMax: true }),
    ...(s.overTime && { overTime: true }),
    ...(s.storedLift !== undefined && { storedLift: s.storedLift }),
    ...(s.plannedWeight !== undefined && { plannedWeight: s.plannedWeight }),
    // Whether a bodyweight set was stored as added load or as the total (#1628).
    ...(s.loggedBodyWeight !== undefined && { loggedBodyWeight: s.loggedBodyWeight }),
    // A staged set's style and stages, which a stage rule of `all` reads (#1740).
    ...(s.setStyle !== undefined && { setStyle: s.setStyle }),
    ...(s.stages !== undefined && { stages: s.stages }),
    // The group the set was done in, which groups the day again on reload (#1744).
    ...(s.setGroup !== undefined && { setGroup: s.setGroup }),
  };
}

/** What {@link planLoggerLift} plans a lift from. */
export interface LoggerLiftInputs {
  /** The lift as the workout returns it. */
  workoutLift: Pick<WorkoutLiftResponse, 'planned' | 'sets' | 'groupTiming' | 'lastSession'>;
  /** Its spec row, resolved for the workout's day (`liftSpecsForWorkout`). */
  spec: LiftingProgramSpecResponse | undefined;
  /** The lift's training max, 0 with none. */
  liftMax: number;
  progression: ProgressionPlan | undefined;
  unit: WeightUnit;
  /** The day's body weight in lbs, for a bodyweight lift; absent for any other lift or with none. */
  bodyWeight?: number;
}

/**
 * A lift's warm-ups and working sets as the logger lists them. The plan comes from the spec, the
 * same as on the details page: the API sends an unlogged planned lift with no sets, and a partly
 * logged lift with only the sets logged so far (#1080). Its progression type shapes it too: a
 * `double` lift plans its range, and a lift with no row on `linear` or `amrap_gated` plans its
 * `repsHigh` (#1211). A bodyweight lift's planned drops cut the added load and keep the day's body
 * weight (#1741). An interval group runs the rounds its timing names (#2066).
 *
 * Each planned set carries the set logged under its number, and a logged set the plan has no slot
 * for (an extra set, or a lift with no prescription) still shows, as logged, after them.
 * `workSets` is the plan's working sets alone, before any logged past it.
 */
export function planLoggerLift({ workoutLift: wl, spec, liftMax, progression, unit, bodyWeight }: LoggerLiftInputs): {
  warmUpSets: WarmUpSetData[];
  workSets: ReturnType<typeof liftSets>['workSets'];
  workingSets: WorkingSetData[];
} {
  const { warmUpSets, workSets } = liftSets(
    groupIntervalRounds(
      planLift(spec, liftMax, { progression, unit, ...(bodyWeight !== undefined && { bodyWeight }) }),
      wl.groupTiming,
    ),
  );

  // `planned: false` is the API's contract for "these sets are logged records".
  const logged = new Map((wl.planned ? [] : wl.sets).map((s) => [s.setNum, s]));

  // The spec's AMRAP flag marks the lift's top set: its heaviest working set, the
  // last of them when the weights are equal (#1086). That is set 1 of a descending
  // (`wtDecrementPct` > 0) lift, the last set of an ascending one (#1819), and the last
  // set of straight sets.
  const topLoad = Math.max(...workSets.map((p) => p.totalLoad));
  const amrapIndex = workSets.map((p) => p.totalLoad).lastIndexOf(topLoad);
  // A work/rest lift's rounds open at last time's reps, round by round (#2150).
  const workRest = wl.groupTiming?.kind === 'workrest';
  const prefill = workRestPrefill(wl.groupTiming, wl.lastSession);
  const workingSets: WorkingSetData[] = workSets.map((p, i) => {
    const { setNum } = p;
    const record = logged.get(setNum);
    logged.delete(setNum);
    return {
      setNum,
      totalLoad: p.totalLoad,
      reps: p.reps,
      // A work/rest round ends on the clock, so none is taken to failure (#2150).
      amrap: Boolean(spec?.amrap) && !workRest && i === amrapIndex,
      ...(record && { existing: toLoggedSet(record) }),
      ...(prefill?.[i] !== undefined && { prefillReps: prefill[i] }),
      // The last set's planned stages, which its form opens with (#1741).
      ...(p.stagePlan && { stagePlan: p.stagePlan }),
    };
  });
  for (const s of [...logged.values()].sort((a, b) => a.setNum - b.setNum)) {
    workingSets.push({ setNum: s.setNum, totalLoad: s.weight, reps: s.reps, amrap: s.amrap, existing: toLoggedSet(s) });
  }
  return { warmUpSets, workSets, workingSets };
}
