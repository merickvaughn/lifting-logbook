import {
  MROUND,
  readWarmUp,
  rowWorkPcts,
  setRepsTarget,
  topSetNum,
  warmUpBasisOf,
  warmUpSets,
  activationExercise,
  atLeastEmptyBar,
  isBarbellLift,
  baseSpecMesocycleWeeks,
  complexIdOf,
  complexMax,
  currentMaxLookup,
  formatWeight,
  offeredAddedLoad,
  mesocycleWeekForProgramWeek,
  noScheduleWorkoutDateUTC,
  plannedLiftRows,
  plannedStages,
  programWorkoutKeys,
  specRowsForWorkoutDay,
} from '@lifting-logbook/core';
import type { ResolvedProgression, WeeklyVolume } from '@lifting-logbook/core';
import type {
  WeightUnit,
  BarbellComplexResponse,
  ComplexComponentResponse,
  ComplexInterval,
  GroupTiming,
  MacrocycleDashboardResponse,
  LiftingProgramSpecResponse,
  PlannedStage,
  SetStyle,
  TrainingMaxResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';

export interface PlannedSet {
  type: 'warmup' | 'work';
  setLabel: string;
  weight: number;
  reps: number;
  /**
   * The plan's style and the stages after the set's first, on the last working set of a row with a
   * last-set plan (#1740, #1741): core's `plannedStages` from the set's weight. Absent on every
   * other set, and when the plan gives the set no stage (a drop plan on a set already at 0).
   */
  stagePlan?: StagePlan;
}

/**
 * A working set's planned stages (#1741): its style, which the logger logs the set as, and the
 * stages, at least one, in total load.
 */
export interface StagePlan {
  setStyle: SetStyle;
  stages: PlannedStage[];
}

/**
 * `sets` with the row's last-set plan on its last working set (#1740), each stage priced from that
 * set's weight and rounded to the row's increment. For a bodyweight lift, given the day's
 * `bodyWeight`, a drop cuts the added load and keeps the body weight (#1608). Unchanged for a row
 * with no plan, and for a complex row, whose rounds can't have stages.
 */
function withLastSetStages(
  sets: PlannedSet[],
  spec: LiftingProgramSpecResponse | undefined,
  bodyWeight: number | undefined,
): PlannedSet[] {
  const last = sets.map((s) => s.type).lastIndexOf('work');
  if (!spec?.lastSet || complexIdOf(spec.lift) !== undefined || last < 0) return sets;
  const { lastSet, increment } = spec;
  return sets.map((s, i) => {
    if (i !== last) return s;
    const stages = plannedStages(lastSet, s.weight, increment, bodyWeight);
    return stages.length > 0 ? { ...s, stagePlan: { setStyle: lastSet.style, stages } } : s;
  });
}

export interface WorkoutDay {
  workoutNum: number;
  week: number;
  /** The day within its week, the `offset` of the rows that plan it (#1848). */
  offset: number;
  date: string; // YYYY-MM-DD
  lifts: LiftingProgramSpecResponse[];
}

export interface WorkoutCell {
  workoutNum: number;
  /** The day of the program, numbered as the program editor numbers them (`programDayNumber`, #1848). */
  dayNumber?: number;
  date: string; // YYYY-MM-DD
  status: 'completed' | 'upcoming' | 'missed' | 'skipped';
  /**
   * `bodyweight`: a bodyweight-component lift, whose set with no load reads as body weight (#2935).
   * `noMax`: the lift has no training max, so its sets are planned at 0 (#3493).
   */
  lifts: { name: string; bodyweight?: boolean; noMax?: boolean; sets: PlannedSet[] }[];
}

/** One week's working sets counted per muscle group and per movement pattern. */
export interface WeekVolumeCounts {
  muscles: WeeklyVolume;
  patterns: WeeklyVolume;
}

export interface WeekRow {
  week: number;
  workouts: WorkoutCell[];
  /**
   * The week's working sets (#1019): Planned from its workouts that aren't skipped, Done from the
   * sets logged, both once each workout's lift overrides apply. Absent where nothing was counted.
   */
  volume?: { planned: WeekVolumeCounts; done: WeekVolumeCounts };
}

/**
 * Tiles a program's stored block to its canonical length and returns the ordered
 * list of workout days, one per distinct `(week, offset)`, with derived dates.
 *
 * Grouping is by `(week, offset)` — not `offset` alone, which collides workouts
 * that share an offset across weeks (5-3-1's 6 workouts, or a 3-week custom
 * program with every lift at offset 0) into a single card. The stored spec is
 * only one repeating block, so it is first expanded to `programLengthWeeks`
 * (leangains 12 wks, rpt 8, etc.); `program` is optional and falls back to the
 * base-spec block length for custom / unregistered programs.
 *
 * `workoutNum` indexes {@link programWorkoutKeys} — the numbering the workout
 * endpoint resolves a workout's day with and schedule generation dates — so a
 * card's `workoutNum` always resolves to the workout it links to (issue #740),
 * with or without a schedule (#1023).
 */
export function buildWorkoutDays(
  specs: LiftingProgramSpecResponse[],
  macrocycleStartDate: string,
  program?: string,
): WorkoutDay[] {
  const [y, m, d] = macrocycleStartDate.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const startDate = new Date(Date.UTC(y, m - 1, d));

  return programWorkoutKeys(program ?? '', specs).map((k, i) => ({
    workoutNum: i + 1,
    week: k.week,
    offset: k.offset,
    // macrocycleStart + (week-1)*7 + offset, via the shared core helper the API's
    // no-schedule detail fallback (toWorkoutResponse) also calls — so a card's
    // date can never drift from the workout it opens (issues #740, #745).
    date: noScheduleWorkoutDateUTC(startDate, k.week, k.offset)
      .toISOString()
      .slice(0, 10),
    // The day's rows through the same helper the workout endpoint plans a day
    // with, so a card and the workout it opens start from the same rows (#1014).
    // Stored rows carry their block week; the card's carry the program week.
    lifts: specRowsForWorkoutDay(specs, k.week, k.offset).map((row) => ({ ...row, week: k.week })),
  }));
}

/**
 * How the Macrocycle Dashboard dates a workout: the day its sets were logged once any are
 * (#2464), as its details page does; else its override if it was rescheduled, else the date
 * the dashboard response lists it on, else its spec-relative date (`WorkoutDay.date`). The
 * grid and the Macrocycle Plan's estimate both date workouts through this, so the two can't
 * drift (issue #1023).
 *
 * With a schedule, the response already orders the planned dates: it lists every workout
 * on its override, else its scheduled date, else its spec-relative date. The fallbacks
 * here matter without a schedule, where `weeks` is empty, and against an older API pod
 * during a non-atomic web/api rolling deploy. That is also why `dateOverrides` and
 * `loggedDates` are read with `?.`: a response missing one degrades instead of crashing the page.
 */
export function workoutDateResolver(
  dashboard: Pick<MacrocycleDashboardResponse, 'weeks' | 'dateOverrides' | 'loggedDates'>,
): (day: Pick<WorkoutDay, 'workoutNum' | 'date'>) => string {
  const listed = new Map<number, string>();
  for (const week of dashboard.weeks) {
    for (const ws of week.workouts) listed.set(ws.workoutNum, ws.date);
  }
  return (day) =>
    dashboard.loggedDates?.[day.workoutNum] ??
    dashboard.dateOverrides?.[day.workoutNum] ??
    listed.get(day.workoutNum) ??
    day.date;
}

/**
 * Computes planned warmup and work sets for a lift given a training max.
 *
 * Uses readWarmUp / PROG_SPEC_WORK_PCTS / MROUND from @lifting-logbook/core — the same math as
 * the spreadsheet layer, without the SpreadsheetCell[][] wrapper. Warm-ups are the row's ramp or
 * custom sets (#2697), each a share of the program's warm-up basis.
 *
 * A row with a load percentage (#1526) plans from that share of the max: each warm-up and work
 * set is its percentage of the scaled max, rounded once to the row's increment, as a computed
 * per-workout weight is (docs/standards/training-max-precision.md).
 *
 * `bodyWeight`, for a bodyweight lift, is the day's body weight, which a drop stage of the row's
 * last-set plan keeps while cutting the added load (#1740).
 *
 * A barbell lift's sets never plan under the empty bar in the lifter's `unit` (#2094).
 */
export function computePlannedSets(
  spec: LiftingProgramSpecResponse,
  liftMax: number,
  bodyWeight?: number,
  unit: WeightUnit = 'lbs',
): PlannedSet[] {
  const trainingMax = liftMax * loadShare(spec);
  // In the order the sets are done: an ascending row's lightest first (#1819).
  const workPcts = rowWorkPcts(spec);

  // Each warm-up set is its share of the program's basis (#2697): the row's load, which is its top
  // set, or the whole max.
  const warmUpBase = warmUpBasisOf(spec) === 'training_max' ? liftMax : trainingMax;
  const warmupSets: PlannedSet[] = warmUpSets(readWarmUp(spec.warmUpPct)).map((set, i) => ({
    type: 'warmup',
    setLabel: `Warm-up ${i + 1}`,
    weight: rowWeight(spec, warmUpBase * set.pct, unit),
    reps: set.reps,
  }));

  const workSets: PlannedSet[] = workPcts.map((pct, i) => ({
    type: 'work',
    setLabel: `Set ${i + 1}`,
    weight: rowWeight(spec, trainingMax * pct, unit),
    // Each set's own target when the row gives them (#1819).
    reps: setRepsTarget(spec, i + 1),
  }));

  return withLastSetStages([...warmupSets, ...workSets], spec, bodyWeight);
}

/**
 * A set's planned weight from its share of the max: rounded to the row's increment, and for a
 * barbell lift raised to the empty bar (#2094).
 */
function rowWeight(spec: LiftingProgramSpecResponse, weight: number, unit: WeightUnit): number {
  const rounded = MROUND(weight, spec.increment);
  return isBarbellLift(spec.lift) ? atLeastEmptyBar(rounded, unit) : rounded;
}

/** The share of the max a row plans from (#1526): its load percentage, or all of it. */
function loadShare(spec: LiftingProgramSpecResponse | undefined): number {
  return spec?.loadPct ?? 1;
}

/**
 * What a lift plans by besides its spec row (#1211): its resolved progression, when
 * its max last moved, and its last session. Without it a lift plans by its row, as before.
 */
export interface ProgressionPlan {
  /** The lift's resolved type, rep range and increment (`resolveProgression`). */
  rule: Pick<ResolvedProgression, 'type' | 'repsLow' | 'repsHigh' | 'increment'>;
  /** When the lift's max last moved: `TrainingMaxResponse.dateUpdated`. */
  maxDate?: string;
  /** A `double` lift's latest session before this workout: its date and each set's reps, by set number. */
  lastSession?: { date: string; reps: number[] };
}

/** How many sets a lift with no spec row plans, unless a `double` lift copies its last session's count. */
const OFF_PROGRAM_SETS = 3;

/** `count` working sets at one weight, numbered from 1, after `warmUps`. */
function flatSets(warmUps: PlannedSet[], count: number, weight: number, repsFor: (i: number) => number): PlannedSet[] {
  const work = Array.from({ length: count }, (_, i): PlannedSet => ({
    type: 'work',
    setLabel: `Set ${i + 1}`,
    weight,
    reps: repsFor(i),
  }));
  return [...warmUps, ...work];
}

/**
 * A `double` lift's plan (#1211): every set at the max, which is the working weight. Right after a
 * bump (the max moved on or after the last session, or there is no last session) it plans the
 * bottom of the range; otherwise each set repeats last session's reps, to beat them. From an own
 * max it plans the bottom: the lift's last session and max date don't say when that max moved.
 */
function planDouble(
  spec: LiftingProgramSpecResponse | undefined,
  max: number,
  plan: ProgressionPlan,
  fromOwnMax: boolean,
  bodyWeight: number | undefined,
  unit: WeightUnit,
): PlannedSet[] {
  const { repsLow, repsHigh, increment } = plan.rule;
  // In a program the row's reps are the top; off it, the lift's `repsHigh`.
  const bottom = repsLow ?? spec?.reps ?? repsHigh;
  if (bottom === null || (!spec && max <= 0)) return [];
  const last = plan.lastSession;
  const day = (date: string) => date.slice(0, 10);
  const bumped = plan.maxDate !== undefined && last !== undefined && day(plan.maxDate) >= day(last.date);
  const lastReps = last && !bumped && !fromOwnMax ? last.reps : [];
  const warmUps = spec ? computePlannedSets(spec, max, undefined, unit).filter((s) => s.type === 'warmup') : [];
  const count = spec?.sets ?? (last?.reps.length || OFF_PROGRAM_SETS);
  // The resolved increment is the row's inside a program, and so is the load percentage.
  const rounded = MROUND(max * loadShare(spec), increment);
  const weight = spec && isBarbellLift(spec.lift) ? atLeastEmptyBar(rounded, unit) : rounded;
  const sets = flatSets(warmUps, count, weight, (i) => lastReps[i] ?? bottom);
  return withLastSetStages(sets, spec, bodyWeight);
}

/**
 * The sets one lift occurrence plans (#1153): its spec row's, from an `own` modification's max
 * when one is given, otherwise from the lift's. The logger, the detail page and the timer share
 * this formula; only the logger passes an own max, when a toggle with one is on. A slot's start-on
 * modifications (#1155) reach only the logger's start state, so the detail page and the timer
 * still plan from the lift's max.
 *
 * A `progression` (#1211; the detail page and the timer too since #1249) plans by the lift's type: a `double` lift
 * plans its range ({@link planDouble}), and a lift with no spec row on `linear` or `amrap_gated`
 * plans {@link OFF_PROGRAM_SETS} sets of its `repsHigh` at its max. Every other lift with a row
 * plans the row. With no spec row and nothing else to go by (an added lift, or a focus lift) it
 * plans nothing. `bodyWeight`, for a bodyweight lift, is the day's body weight, so a drop stage of
 * the row's last-set plan cuts the added load and keeps it (#1740). `unit` is the lifter's, which
 * sets the empty bar a barbell lift's sets plan no lower than (#2094).
 */
export function planLift(
  spec: LiftingProgramSpecResponse | undefined,
  liftMax: number,
  {
    ownMax,
    progression,
    bodyWeight,
    unit = 'lbs',
  }: {
    ownMax?: number;
    progression?: ProgressionPlan | undefined;
    bodyWeight?: number | undefined;
    unit?: WeightUnit;
  } = {},
): PlannedSet[] {
  const max = ownMax ?? liftMax;
  const rule = progression?.rule;
  if (progression && rule?.type === 'double') return planDouble(spec, max, progression, ownMax !== undefined, bodyWeight, unit);
  if (spec) return computePlannedSets(spec, max, bodyWeight, unit);
  const repsHigh = rule?.repsHigh;
  if (rule && (rule.type === 'linear' || rule.type === 'amrap_gated') && repsHigh != null && max > 0) {
    return flatSets([], OFF_PROGRAM_SETS, MROUND(max, rule.increment), () => repsHigh);
  }
  return [];
}

/**
 * What a lift with no max is asked for (#3544): the reps of the set its row plans heaviest, and the
 * share of the max that set is planned at, so a weight lifted for those reps gives the max back
 * (`maxFromWorkingWeight`). A row's top set is at its load percentage ({@link computePlannedSets});
 * a `double` lift plans every set there at the bottom of its range ({@link planDouble}).
 */
export function workingWeightBasis(
  spec: LiftingProgramSpecResponse,
  progression: ProgressionPlan | undefined,
): { share: number; reps: number } {
  const share = loadShare(spec);
  const rule = progression?.rule;
  if (rule?.type === 'double') return { share, reps: rule.repsLow ?? spec.reps };
  return { share, reps: setRepsTarget(spec, topSetNum(spec)) };
}

/**
 * A lift's sets as an interval group runs them (#2066): an `every Ns xR` group does R rounds, so
 * its work sets are R, each at the row's work set for that round (the last one repeated, or the
 * extras cut) and labelled for its round. The last planned work set's last-set plan stays on the last
 * round when that set is the one it repeats; when the rounds cut it, the plan goes with it, since its
 * stages are priced from that set's weight. Any other timing, or none, keeps the plan.
 *
 * A work/rest timing (#2150, `20s on 10s off x8`) does its rounds at one weight: each round is the
 * row's first work set, labelled `Round k`, with no last-set plan, which a clock has no room for.
 */
export function groupIntervalRounds(planned: readonly PlannedSet[], timing: GroupTiming | undefined): PlannedSet[] {
  const work = planned.filter((s) => s.type === 'work');
  // A work/rest timing's rounds (#2150) are all the row's top set, its heaviest working set (the
  // last of an ascending row), which is the set progression reads the max from.
  const top = work.reduce<PlannedSet | undefined>((best, s) => (best === undefined || s.weight > best.weight ? s : best), undefined);
  if (timing?.kind === 'workrest' && top !== undefined) {
    const { stagePlan: _plan, ...set } = top;
    const rounds = Array.from({ length: timing.rounds }, (_, k): PlannedSet => ({ ...set, setLabel: `Round ${k + 1}` }));
    return [...planned.filter((s) => s.type === 'warmup'), ...rounds];
  }
  if (timing?.kind !== 'interval' || work.length === 0) return [...planned];
  const last = work.length - 1;
  const rounds = Array.from({ length: timing.rounds }, (_, k) => k).flatMap((k): PlannedSet[] => {
    const source = work[Math.min(k, last)];
    if (source === undefined) return [];
    const { stagePlan: sourcePlan, ...set } = source;
    const stagePlan = k === timing.rounds - 1 && k >= last ? sourcePlan : undefined;
    return [{ ...set, setLabel: `Set ${k + 1}`, ...(stagePlan && { stagePlan }) }];
  });
  return [...planned.filter((s) => s.type === 'warmup'), ...rounds];
}

/**
 * A plan as the logger lays it out: the warm-ups, then the working sets numbered from 1. The page
 * builds a lift's sets with it and the logger re-plans with it, so a re-planned set lines up with
 * the slot it replaces (#1153). A working set the plan stages keeps its style and stages (#1741).
 */
export function liftSets(planned: readonly PlannedSet[]): {
  warmUpSets: { reps: number; totalLoad: number }[];
  workSets: { setNum: number; reps: number; totalLoad: number; stagePlan?: StagePlan }[];
} {
  return {
    warmUpSets: planned.filter((s) => s.type === 'warmup').map((s) => ({ reps: s.reps, totalLoad: s.weight })),
    workSets: planned
      .filter((s) => s.type === 'work')
      .map((s, i) => ({
        setNum: i + 1,
        reps: s.reps,
        totalLoad: s.weight,
        ...(s.stagePlan && { stagePlan: s.stagePlan }),
      })),
  };
}

/** What a slot naming a complex plans (#1495), beside its sets. */
export interface ComplexPlan {
  /** False for a complex that wasn't found: deleted, or the complexes couldn't be read. */
  found: boolean;
  /** The complex's name, or {@link UNKNOWN_COMPLEX} when it wasn't found. */
  name: string;
  /** In order, each with its reps per round and the name to show. */
  components: ComplexComponentResponse[];
  /**
   * The name of the component whose max the weight comes from; absent while unplanned, or when the
   * complex has a training max of its own.
   */
  limitingLift?: string;
  /** Set when the complex plans from a training max of its own (#1571), not its weakest lift's. */
  ownMax?: true;
  /** Its interval timing (#1556); absent for a complex timed like any lift. */
  interval?: ComplexInterval;
  /**
   * Components with no training max, each as stored (where a max is saved) and by name. The complex
   * plans nothing until each has one.
   */
  missing: { lift: string; name: string }[];
}

/** Shown for a row whose complex was deleted, or couldn't be read. */
export const UNKNOWN_COMPLEX = 'Unknown complex';

/**
 * The name to show for a slot's `lift`: the lift itself, or for `complex:<id>` the complex's name,
 * or {@link UNKNOWN_COMPLEX} when it isn't in `complexes`. For pages that list slots without
 * planning them.
 */
export function liftDisplayName(lift: string, complexes: readonly Pick<BarbellComplexResponse, 'id' | 'name'>[]): string {
  const id = complexIdOf(lift);
  if (id === undefined) return lift;
  return complexes.find((c) => c.id === id)?.name ?? UNKNOWN_COMPLEX;
}

/**
 * The name a plan shows for a slot: the complex's, for a slot that names one, otherwise its lift
 * as `name` shows it. `name` names a lift stored under an id (#1780); without it the lift shows as
 * stored, which the timer keys its plan by.
 */
export function slotName(
  detail: { lift: string; complex?: Pick<ComplexPlan, 'name'> },
  name: (lift: string) => string = (lift) => lift,
): string {
  return detail.complex?.name ?? name(detail.lift);
}

/**
 * A slot that names a complex (`complex:<id>`), planned by the weakest-link rule (#1495): its row's
 * percentages of its lowest component max, rounded as any planned set is ({@link computePlannedSets}).
 * A complex is usually run well under that max, which the row says with a load percentage (#1526).
 * The complex has no progression and no max of its own. A component with no max, or a complex not
 * in `complexes`, plans nothing. `undefined` for a slot that names a lift.
 *
 * A component's max is found under the lift as stored (a custom lift's id, #1291) or, failing that,
 * under its name. No round plans under the empty bar in the lifter's `unit` (#2094).
 */
export function planComplex(
  lift: string,
  spec: LiftingProgramSpecResponse | undefined,
  maxFor: (lift: string) => number | undefined,
  complexes: readonly BarbellComplexResponse[],
  unit: WeightUnit = 'lbs',
): { complex: ComplexPlan; tm: number; plannedSets: PlannedSet[] } | undefined {
  const id = complexIdOf(lift);
  if (id === undefined) return undefined;
  const found = complexes.find((c) => c.id === id);
  if (!found) {
    return { complex: { found: false, name: UNKNOWN_COMPLEX, components: [], missing: [] }, tm: 0, plannedSets: [] };
  }
  const nameOf = (key: string) => found.components.find((c) => c.lift === key)?.name ?? key;
  const complex = {
    found: true,
    name: found.name,
    components: found.components,
    // `!= null`: an API from before #1556 sends no `interval` at all.
    ...(found.interval != null && { interval: found.interval }),
  };
  const plan = (tm: number, extra: Pick<ComplexPlan, 'limitingLift' | 'ownMax'>) => {
    const rowSets = spec ? computePlannedSets(spec, tm, undefined, unit) : [];
    return {
      complex: { ...complex, ...extra, missing: [] },
      tm,
      // A timed complex is done in rounds (#1556), on every page that plans it.
      plannedSets: complex.interval === undefined ? rowSets : intervalRounds(rowSets, complex.interval),
    };
  };
  // A max of its own replaces the weakest-link max (#1571), so the row's percentages apply to it
  // and a component with no max doesn't hold it up. `!= null`: an API before #1571 sends none.
  if (found.trainingMax != null) return plan(found.trainingMax, { ownMax: true });
  const max = complexMax(found.components, (key) => maxFor(key) ?? maxFor(nameOf(key)));
  if ('missing' in max) {
    const missing = max.missing.map((key) => ({ lift: key, name: nameOf(key) }));
    return { complex: { ...complex, missing }, tm: 0, plannedSets: [] };
  }
  return plan(max.weight, { limitingLift: nameOf(max.limitingLift) });
}

/** A complex's interval timing in words (#1556), e.g. `60 s work, 30 s rest, up to 10 rounds`. */
export function describeInterval({ workSeconds, restSeconds, rounds }: ComplexInterval): string {
  return `${workSeconds} s work, ${restSeconds} s rest, up to ${rounds} ${rounds === 1 ? 'round' : 'rounds'}`;
}

/**
 * A timed complex's sets as the workout times them (#1556): its warm-ups, then a work set per
 * round, labelled `Round k`, each at the first working weight the row plans. Sets with no working
 * set are returned as they are.
 */
export function intervalRounds(plannedSets: readonly PlannedSet[], interval: ComplexInterval): PlannedSet[] {
  const firstWork = plannedSets.find((s) => s.type === 'work');
  if (firstWork === undefined) return [...plannedSets];
  return [
    ...plannedSets.filter((s) => s.type === 'warmup'),
    ...Array.from({ length: interval.rounds }, (_, k) => ({ ...firstWork, setLabel: `Round ${k + 1}` })),
  ];
}

export interface MacrocycleProgress {
  completedWorkouts: number;
  totalWorkouts: number;
  /** 0–100, rounded to the nearest integer. 0 when totalWorkouts is 0. */
  percent: number;
}

/**
 * Workout-completion progress for the current macrocycle, derived from the WeekRow[]
 * the dashboard already assembles (see MacrocycleDashboardGrid). Only
 * status === 'completed' counts toward the numerator; skipped and missed
 * workouts still count toward the denominator (they're part of the macrocycle) but
 * weren't performed, so they don't count as done.
 */
export function computeMacrocycleProgress(weeks: WeekRow[]): MacrocycleProgress {
  let completedWorkouts = 0;
  let totalWorkouts = 0;
  for (const row of weeks) {
    for (const cell of row.workouts) {
      totalWorkouts++;
      if (cell.status === 'completed') completedWorkouts++;
    }
  }
  const percent =
    totalWorkouts > 0 ? Math.round((completedWorkouts / totalWorkouts) * 100) : 0;
  return { completedWorkouts, totalWorkouts, percent };
}

/**
 * One lift of a workout as the detail page renders it and the timer plans it.
 *
 * Built by {@link buildLiftDetails}, index-aligned with `workout.lifts`; the
 * timer reads it through `toTimerLiftPlans`, so this is the one shape both
 * routes share (issue #984).
 */
export interface WorkoutLiftDetail {
  lift: string;
  /** Training max in lbs — the storage unit; display conversion happens later. */
  tm: number;
  /**
   * The lift's activation movement, or `undefined` when the program names none.
   *
   * Narrowed exactly once, here, via `activationExercise`: the spec's raw
   * `activation` column may carry a sheet's "none" placeholder (`'n/a'`), which
   * is not a movement. A name the catalog knows reads as the catalog lift's name
   * (`S. Pulldown` is "Straight-Arm Pulldown", #3066), so the value can differ from
   * the stored column; don't match on it. Named `activationMovement`
   * rather than `activation` so a consumer still expecting the raw column fails
   * to compile instead of re-narrowing — or forgetting to.
   *
   * Required-but-nullable, not optional: an optional key would let the raw-column
   * shape satisfy this interface structurally (excess-property checking only fires
   * on a fresh literal passed directly as an argument), which is exactly the
   * substitution the rename exists to prevent. Every construction site — fixtures
   * included — therefore has to spell the decision out.
   */
  activationMovement: string | undefined;
  warmUpCount: number;
  workCount: number;
  plannedSets: PlannedSet[];
  /** Set when the slot names a complex (#1495); `tm` is then its limiting component's max. */
  complex?: ComplexPlan;
  /**
   * Set when the lift is a bodyweight-component lift (#1326): its max and planned loads are total
   * load. `bodyWeight` is the same-day body weight in lbs, or `null` when none is known.
   */
  bodyweight?: { bodyWeight: number | null };
  /** The group the workout plans the lift in (`WorkoutLiftResponse.group`), which the timer runs round by round (#1744). */
  group?: string;
  /** How that group is timed (`WorkoutLiftResponse.groupTiming`, #2066): the timer starts an interval group's rounds by it. */
  groupTiming?: GroupTiming;
}

/** Shown in place of a bodyweight lift's weight when the day has no body weight to subtract. */
export const BODY_WEIGHT_UNKNOWN = 'body weight not logged';

/**
 * A bodyweight lift's working set with nothing added (#2935): its load is the lifter's body
 * weight, which a "+0 lbs" or "0 lbs" read as missing. A planned total of 0 (no training max)
 * adds nothing whatever the body weight, so it reads this way with no weigh-in too.
 */
export const BODY_WEIGHT_ONLY = 'Body weight';

/**
 * A planned set's weight as the logger shows it (#1326): "+added" (or "BW" for a warm-up at or
 * under body weight) for a bodyweight-component lift with a known body weight, the plain load for
 * any other lift, and {@link BODY_WEIGHT_UNKNOWN} for a bodyweight lift with none, rather than a
 * total load that reads as the added weight.
 */
export function formatPlannedWeight(
  set: Pick<PlannedSet, 'type' | 'weight'>,
  detail: Pick<WorkoutLiftDetail, 'bodyweight'>,
  unit: WeightUnit,
): string {
  if (!detail.bodyweight) return formatWeight(set.weight, 'lbs', unit);
  const { bodyWeight } = detail.bodyweight;
  if (set.type !== 'warmup' && set.weight === 0) return BODY_WEIGHT_ONLY;
  if (bodyWeight === null) return BODY_WEIGHT_UNKNOWN;
  if (set.type === 'warmup' && set.weight <= bodyWeight) return 'BW';
  const added = offeredAddedLoad(set.weight, bodyWeight);
  if (added === 0) return BODY_WEIGHT_ONLY;
  return `+${formatWeight(added, 'lbs', unit)}`;
}

/**
 * The spec row prescribing each of a workout's lifts, index-aligned with
 * `workout.lifts`; `undefined` where the program plans none on that day (a lift
 * logged ad hoc, or one added through Manage Lifts or swapped into an added
 * lift's slot, #1026).
 *
 * `workout.week` is the *program* week while `specs` is the one stored block, so
 * the day resolves through the block week at the workout's `offset` — the same
 * `specRowsForWorkoutDay` the API chose the day's lifts with (issue #1014). A
 * Manage Lifts replacement is looked up by the slot it `replaces`: a swap changes
 * the movement, not the slot, so it inherits that prescription (the caller prices
 * it from the replacement's own training max). A lift the day lists twice takes the row
 * of its `occurrence` (or, for a swap, `replacesOccurrence`), not its position (#1637).
 * Both steps are core's
 * `plannedLiftRows`, the rule progression resolves a planned lift with too.
 *
 * `offset: null` is a workout the program has no day for (#1023): nothing on it
 * has a prescription. A response with no `offset` at all comes from an API that
 * predates the field — an API rolled back under a newer web — and can only be
 * matched on its block week.
 */
export function liftSpecsForWorkout(
  workout: Pick<WorkoutResponse, 'week' | 'offset' | 'lifts'>,
  specs: readonly LiftingProgramSpecResponse[],
): (LiftingProgramSpecResponse | undefined)[] {
  let dayRows: readonly LiftingProgramSpecResponse[];
  if (workout.offset === null) {
    dayRows = [];
  } else if (workout.offset !== undefined) {
    dayRows = specRowsForWorkoutDay(specs, workout.week, workout.offset);
  } else {
    const mesocycleWeek = mesocycleWeekForProgramWeek(workout.week, baseSpecMesocycleWeeks(specs));
    dayRows = specs.filter((s) => s.week === mesocycleWeek);
  }
  return plannedLiftRows(dayRows, workout.lifts);
}

/**
 * Derives the per-lift plan for a workout from the program spec and the
 * training maxes — one entry per `workout.lifts` entry, in order, never
 * filtered: position is a lift occurrence's identity for the timer (ADR-035
 * Amendment 4), so a lift with no training max is kept as an empty plan.
 * Each lift's prescription comes from {@link liftSpecsForWorkout}; its weights
 * from its own training max — a replacement's, not its slot's. `progressions`,
 * index-aligned with `workout.lifts` like the result, plans each lift by its
 * progression type as the logger does (#1249); without one a lift plans by its row.
 * A slot naming a complex plans by {@link planComplex}, from `complexes`. `unit` is the lifter's,
 * for the empty bar (#2094).
 */
export function buildLiftDetails(
  workout: Pick<WorkoutResponse, 'week' | 'offset' | 'lifts'>,
  specs: readonly LiftingProgramSpecResponse[],
  maxes: readonly Pick<TrainingMaxResponse, 'lift' | 'weight' | 'dateUpdated'>[],
  progressions: readonly (ProgressionPlan | undefined)[] = [],
  complexes: readonly BarbellComplexResponse[] = [],
  unit: WeightUnit = 'lbs',
): WorkoutLiftDetail[] {
  const maxFor = currentMaxLookup(maxes);
  const liftSpecs = liftSpecsForWorkout(workout, specs);
  return workout.lifts.map((wl, i) => {
    const spec = liftSpecs[i];
    const complexPlan = planComplex(wl.lift, spec, (lift) => maxFor(lift)?.weight, complexes, unit);
    if (complexPlan) {
      const { plannedSets } = complexPlan;
      return {
        lift: wl.lift,
        tm: complexPlan.tm,
        activationMovement: activationExercise(spec?.activation),
        warmUpCount: plannedSets.filter((s) => s.type === 'warmup').length,
        workCount: plannedSets.filter((s) => s.type === 'work').length,
        plannedSets,
        complex: complexPlan.complex,
      };
    }
    const tm = maxFor(wl.lift)?.weight ?? 0;
    // The timer and this page plan from the lift's max; a slot's start-on modifications (#1155)
    // only set the logger's toggles.
    // An interval group runs the rounds its timing names (#2066).
    const plannedSets = groupIntervalRounds(planLift(spec, tm, { progression: progressions[i], unit }), wl.groupTiming);
    return {
      lift: wl.lift,
      tm,
      activationMovement: activationExercise(spec?.activation),
      warmUpCount: plannedSets.filter((s) => s.type === 'warmup').length,
      workCount: plannedSets.filter((s) => s.type === 'work').length,
      plannedSets,
      ...(wl.group !== undefined && { group: wl.group }),
      ...(wl.groupTiming !== undefined && { groupTiming: wl.groupTiming }),
    };
  });
}
