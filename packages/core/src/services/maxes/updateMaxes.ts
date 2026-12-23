import type { GroupTiming, LastSetPlan, LiftModificationMaxMode, MaxReductionFlag, ProgressionType, WeekType } from "@lifting-logbook/types";
import { rowGroupOptOut } from "@lifting-logbook/types/values";
import { floorToIncrement, MROUND, setRepsTarget, topSetNum } from "@src/core/constants";
import { LiftingProgramSpec, LiftOverride, LiftRecord, ModificationMax, TrainingMax } from "@src/core/models";
import { lookupLift, NamedLift } from "../../catalog/builtInLift";
import { currentMaxLookup, liftIdFor, lookupByLift } from "../../catalog/liftIdentity";
import {
  baseSpecMesocycleWeeks,
  mesocycleWeekForProgramWeek,
  programWorkoutKeys,
  specRowsForWorkoutDay,
} from "../../presets/programLengths";
import { roundToDisplay } from "../../utils/weightUnit";
import { sessionMeetsLastSetPlan } from "../sets/lastSetPlan";
import { resolveDayPrescriptions } from "../workout/dayPrescriptions";
import {
  LiftProgressionMeta,
  ResolvedProgression,
  resolveProgression,
  storedLiftProgression,
  UserProgressionDefault,
} from "./resolveProgression";

const ABNORMAL_KEYWORDS = ['injury', 'unusual stimulus', 'skip'];

function isAbnormal(notes: string): boolean {
  const lower = notes.toLowerCase();
  return ABNORMAL_KEYWORDS.some((kw) => lower.includes(kw));
}

export type { MaxReductionFlag };

/**
 * A lift whose records `updateMaxes` left out (#1150): it has no training max; it has no spec
 * row and no progression settings were given to progress it by; or, off-program, its resolved
 * type needs a rep target and none resolved (#1211). Imported history often names lifts the
 * program doesn't plan.
 */
export interface SkippedLift {
  /** The lift as its first skipped record names it. */
  lift: string;
  reason: 'no-training-max' | 'no-program-spec' | 'no-target-reps';
}

export interface UpdateMaxesResult {
  maxes: TrainingMax[];
  flagged: MaxReductionFlag[];
  /** One entry per lift (however its records spell it) and reason, in the order its first record appears. */
  skipped: SkippedLift[];
  /** Every own max given in `modificationMaxes`, moved where a set moved it, plus any it created (#1153). */
  modificationMaxes: ModificationMax[];
}

/** The lifter's progression settings, which resolve each lift's type, rep range and increment (#1211). */
export interface ProgressionSettings {
  /** The lifter's `lift_metadata` rows. A crossed rep range reads as unset (`storedLiftProgression`). */
  liftMeta: readonly ({ lift: string } & LiftProgressionMeta)[];
  /** The lifter's default from Settings; null means the catalog's defaults apply. */
  userDefault: UserProgressionDefault | null;
  /** `user_settings.defaultWeightIncrement`, the off-program increment's last fallback. */
  defaultWeightIncrement: number | null;
  /** The lifter's custom lifts. A name one of them takes means it, and a custom lift has no catalog default (`lookupLift`). */
  customLifts: readonly NamedLift[];
}

/**
 * Each lift's progression from the lifter's settings, as `updateMaxes` reads it: the lift's own
 * `lift_metadata` row under any spelling of the lift, then the lifter's default, then the
 * catalog's for a built-in. Import's Assign step preselects from it too (#1212).
 */
export function progressionLookup(settings: ProgressionSettings): {
  /** The lift's stored `lift_metadata` row, under whichever spelling it was saved. */
  liftMetaFor: (lift: string) => ({ lift: string } & LiftProgressionMeta) | undefined;
  /** The lift's progression, inside a program when given its spec `row`. */
  resolve: (lift: string, row?: LiftingProgramSpec | null) => ResolvedProgression;
} {
  const liftMetaFor = lookupByLift(settings.liftMeta.map((m) => [m.lift, storedLiftProgression(m)] as const));
  const catalogFor = (lift: string) => {
    const { builtIn, custom } = lookupLift(lift, settings.customLifts);
    return custom ? undefined : builtIn;
  };
  return {
    liftMetaFor,
    resolve: (lift, row) =>
      resolveProgression(row, liftMetaFor(lift), settings.userDefault, catalogFor(lift), settings.defaultWeightIncrement),
  };
}

export interface UpdateMaxesOptions {
  /** The records' program, which numbers its workouts (`programWorkoutKeys`). */
  program: string;
  /** Each workout's Manage Lifts overrides by `workoutNum`, in the order the repositories return them. */
  liftOverrides: ReadonlyMap<number, readonly LiftOverride[]>;
  /**
   * The `maxMode` of each modification the records name, by id (#1152). An id it doesn't have
   * reads as `none`, the default, so a set whose modifications are unknown moves no max.
   * Required, so a caller can't leave it out and read every modified set as `none` (#1243).
   */
  modificationModes: ReadonlyMap<string, LiftModificationMaxMode>;
  /**
   * The program's own maxes, which sets with an `own` modification move (#1153). Required, so a
   * caller can't leave it out and have an `own` set start that max over, unflagged (#1243).
   */
  modificationMaxes: readonly ModificationMax[];
  /**
   * The lifter's progression settings (#1211). With them, a lift's type falls through from its
   * spec row to its own value, the lifter's default and the catalog's, and a lift with no spec
   * row progresses by its own target. Without them only a spec row's `progression` applies,
   * every other row follows `amrap_gated`, and a lift with no spec row is skipped.
   */
  progression?: ProgressionSettings;
  /**
   * Set when the macrocycle the records belong to is ending (`startNewMacrocycle`). An off-program
   * `percent_wave` lift has no wave to follow, so its max moves once, then (#1211).
   */
  endOfMacrocycle?: boolean;
}

/**
 * Which max a set moves (#1153): none if any of its modifications is `none`; otherwise an `own`
 * one's max; otherwise, with no modifications or only `lift` ones, the lift's. A set carries at most
 * one `own`, which the API enforces on write.
 */
function targetOf(
  record: Pick<LiftRecord, 'modifications'>,
  modes: ReadonlyMap<string, LiftModificationMaxMode>,
): 'none' | 'lift' | { own: string } {
  const ids = record.modifications ?? [];
  const modeOf = (id: string) => modes.get(id) ?? 'none';
  if (ids.some((id) => modeOf(id) === 'none')) return 'none';
  const own = ids.find((id) => modeOf(id) === 'own');
  return own === undefined ? 'lift' : { own };
}

/**
 * Whether a set can move any max: it belongs to the lift's first occurrence in its workout
 * (#1027) and wasn't done in a complex, whose weight its weakest lift sets (#1494).
 */
function canMoveAMax(record: Pick<LiftRecord, 'occurrence' | 'complex'>): boolean {
  return !record.occurrence && !record.complex;
}

/**
 * Whether a set moves its lift's own training max: {@link canMoveAMax} holds and
 * {@link targetOf} sends it to the lift's max.
 */
export function movesLiftMax(
  record: Pick<LiftRecord, 'modifications' | 'occurrence' | 'complex'>,
  modes: ReadonlyMap<string, LiftModificationMaxMode>,
): boolean {
  return canMoveAMax(record) && targetOf(record, modes) === 'lift';
}

/** What moves a max for one record: its resolved type and increment, read against its row or its own target. */
interface Rule {
  type: ProgressionType;
  /** The row's; `training` for a lift with no row. */
  weekType: WeekType;
  /** The row's set count; undefined for a lift with no row, where every logged set counts. */
  sets: number | undefined;
  /** The rep target: the row's `reps`, else the resolved `repsHigh`. */
  target: number | null;
  /**
   * The set number that decides a training week (#1819): the row's top set, its last when the row
   * ascends, else 1. 1 for a lift with no row.
   */
  topSet: number;
  /** A set's own rep target (#1819): its entry in the row's per-set targets, else the row's reps. */
  targetFor: (setNum: number) => number;
  increment: number;
  /** The row's load percentage (#1526): the share of the max its sets were planned at. 1 for none. */
  loadShare: number;
  /** The row doesn't move the max (#1527): a volume slot beside the lift's main slot. */
  holdsMax: boolean;
  /**
   * The last-set plan of the record's own day's row (#1740): with the stage rule `all`, the session
   * moves the max only with its last working set (set number `sets`) logged and every planned stage
   * done ({@link sessionMeetsLastSetPlan}). Undefined for no plan, and for a record its day doesn't
   * plan (an added lift), which falls back to the lift's first row for everything else but has no
   * plan of its own, as the workout response gives it none. With it, the row's own `increment`
   * (not the progression's {@link increment}), which the plan's drops round to, so the stages the
   * set owes are the ones its plan could give it.
   */
  lastSet: { plan: LastSetPlan; increment: number } | undefined;
  /**
   * The capped group's timing a `density` record's zone ran under (#2065): its own day's row's, so
   * an added lift that falls back to another day's row has no zone and moves nothing.
   */
  cap: Extract<GroupTiming, { kind: 'cap' }> | undefined;
}

/** The types a session's sets move, by reading a rep target. Finish workout's reset reads the same (#1580). */
export const NEEDS_TARGET: ReadonlySet<ProgressionType> = new Set(['linear', 'double', 'amrap_gated']);

/**
 * Updates training maxes based on lift records and program spec.
 *
 * Behavior varies by weekType:
 *  - 'training' (default): the max moves by the record's resolved progression type (#1211):
 *      - `amrap_gated`: the top set's reps >= its target; new TM = weight + increment. The top set is
 *        set 1, or the last set of an ascending row (#1819), and a row's per-set targets give each
 *        set its own. Today's rule, and
 *        what a row with no type follows when no progression settings are given.
 *      - `linear` and `double`: every set of the session reaches the target (inside a program, at
 *        least the row's `sets` of them); new TM = set 1's weight + increment. For `double` the
 *        target is the top of the range.
 *        On a row with a load percentage, "weight + increment" for the three types above is the max
 *        whose share plans that weight ({@link progressedMax}, #1840).
 *      - `percent_wave`: no set moves it. The max moves by the increment once per wave: in the
 *        last spec week that plans the lift, once per pass through the spec's weeks, when the max
 *        is older than that week's first set; a program that tiles its spec twice has two waves.
 *        A test week ending a wave sets the max by its attempt instead. Off-program, once at
 *        `endOfMacrocycle`.
 *      - `manual`: never.
 *    A set reaches the target by its own (first stage's) reps. When the record's own day's row has a
 *    last-set plan with the stage rule `all` (#1740), the session also needs its last working set
 *    (`setNum === spec.sets`) logged in the plan's style with each planned stage at its planned
 *    reps (`sessionMeetsLastSetPlan`), for every type above, `amrap_gated` included. The new TM
 *    still comes from set 1's weight. Rule `first` reads the set alone, a set's later stages never
 *    move a max on their own, and a lift its day doesn't plan has no plan from its fallback row.
 *  - 'test': uses final set (setNum === spec.sets); any non-zero reps without abnormal notes → new TM = weight (no increment).
 *            Abnormal-notes fallback: walk backwards through sets until an unaffected set is found.
 *            The same for every type.
 *  - 'deload': no progression — returns input maxes unchanged, for every type.
 *
 * A row with `holdsMax` (#1527) moves no max in any week: its sets neither propose a max, flag a
 * reduction, nor end a percent_wave wave, and it is never the row a lift's other sets fall back to
 * or the last week of its wave. A row without it is unchanged. Where a day plans a lift twice, only
 * its first slot's sets can move the max (#1027), so the setting matters on that first slot.
 *
 * The target is the row's `reps` inside a program, and the resolved `repsHigh` off it; the
 * increment is the row's inside a program and the lift's own, then the default's, off it
 * (`resolveProgression`). An off-program lift whose type needs a target and has none is
 * skipped as `no-target-reps`.
 *
 * In both training and test weeks, if the computed new TM would be lower than the current TM,
 * the update is NOT applied. Instead the lift is added to `flagged` so the caller can surface
 * the proposed reduction for explicit user review.
 *
 * A record's spec row is its workout day's, resolved the way the workout pages resolve
 * it (issue #1028): the block week its program week tiles from, at the day's offset
 * (`specRowsForWorkoutDay`), and for a Manage Lifts replacement, the row of the slot it
 * took (`resolveDayPrescriptions`), so it progresses its own training max by the slot's rules.
 * Sets logged under a slot's earlier name, before a swap, take the slot's row too, and
 * still progress their own lift's max. A record the day doesn't prescribe (an added
 * lift, or a workout past the program's last day) falls back to the lift's first spec
 * row, as before.
 *
 * A record whose lift has no training max is skipped and listed in `skipped`, so one unplanned
 * lift doesn't stop the rest from progressing (#1150). So is one with no spec row when no
 * progression settings are given.
 *
 * A bodyweight lift's max is in total load (#1613). A set the logger stored as added load reads as
 * that plus the body weight it subtracted ({@link LiftRecord.loggedBodyWeight}); any other set,
 * such as an imported one, holds the total and reads as stored.
 */
export function updateMaxes(
  programSpec: LiftingProgramSpec[],
  trainingMaxes: TrainingMax[],
  liftRecords: LiftRecord[],
  options: UpdateMaxesOptions,
): UpdateMaxesResult {
  const newMaxes: TrainingMax[] = trainingMaxes.map((tm) => ({ ...tm }));
  // Each max as the recalculation found it: the sets were planned from it (#1855).
  const startWeights = new Map<TrainingMax, number>(newMaxes.map((m) => [m, m.weight]));
  const ownStartWeights = new Map(options.modificationMaxes.map((m) => [m.modificationId, m.weight]));
  const flagged: MaxReductionFlag[] = [];
  const skipped: SkippedLift[] = [];
  const skippedKeys = new Set<string>();
  const skip = (lift: string, reason: SkippedLift['reason']) => {
    const key = `${reason}:${liftIdFor(lift)}`;
    if (skippedKeys.has(key)) return;
    skippedKeys.add(key);
    skipped.push({ lift, reason });
  };

  // Where a day plans a lift twice, its first occurrence progresses it, under the row
  // `resolveDayPrescriptions` gives the lift. A later occurrence (a second slot of the lift,
  // such as extra volume) has its own prescription and its own set numbers, and would
  // otherwise be read as a second set 1 under the first occurrence's rules (#1027).
  // A row's group doesn't change this: a set done in a superset or circuit moves the max as
  // it would alone (#1739).
  // A set whose modifications send it elsewhere is left out here, so it neither moves the lift's
  // max nor counts as a test week's attempt at it (#1152). Its own max is moved below.
  // A held set (#1578) is left out of every max: not a deciding set, a session set, a test week's
  // attempt, or a wave's. It is still a set for `missingTrainingMaxes`' estimate, so it's dropped
  // here rather than in `movesLiftMax`.
  const progressed = liftRecords.filter((r) => !r.holdsMax && movesLiftMax(r, options.modificationModes));

  // Lookups built once rather than scanned once per record (issue #983). A record, its
  // max and its spec row can each spell the lift differently (#1118), so they join on
  // `liftIdFor`. The map holds the same objects that sit in `newMaxes`, so a mutation
  // through it lands in the returned array.
  const maxFor = currentMaxLookup(newMaxes);
  // A record its own day doesn't plan falls back to the lift's first row, preferring one that moves
  // the max (#1527): a volume slot that holds it mustn't stop the lift's other sets progressing.
  const holds = (ps: LiftingProgramSpec) => ps.holdsMax === true;
  const programSpecFor = lookupByLift(
    [...programSpec.filter((ps) => !holds(ps)), ...programSpec.filter(holds)].map((ps) => [ps.lift, ps] as const),
  );

  // Each workout's stored lift name → its spec row, built once per workout.
  const days = programWorkoutKeys(options.program, programSpec);
  const specByWorkout = new Map<number, (name: string) => LiftingProgramSpec | undefined>();
  // A record's row and whether its own day plans it there: a record the day doesn't plan (an added
  // lift) takes the lift's first row for its progression but none of that row's last-set plan.
  const specFor = (record: LiftRecord): { spec: LiftingProgramSpec | undefined; ownDay: boolean } => {
    let dayRowFor = specByWorkout.get(record.workoutNum);
    if (!dayRowFor) {
      const day = days[record.workoutNum - 1];
      const dayRows = day ? specRowsForWorkoutDay(programSpec, day.week, day.offset) : [];
      const overrides = options.liftOverrides.get(record.workoutNum) ?? [];
      const rowFor = lookupByLift(resolveDayPrescriptions(dayRows, overrides).rowByStoredLift);
      // A workout that split a row group (#1846) ran its lifts untimed, as the workout read drops the
      // split group's timing, so a timed row progresses there by its own sets: a work/rest row
      // (#2150) by its row's sets, not its rounds, and a capped row (#2065) with no zone.
      const optedOut = new Set(overrides.filter((o) => o.action === "ungroup").map((o) => o.lift));
      const untimed = new Map<LiftingProgramSpec, LiftingProgramSpec>();
      dayRowFor = (name) => {
        const row = rowFor(name);
        if (!row?.group || !row.groupTiming || !optedOut.has(rowGroupOptOut(row.group))) return row;
        let split = untimed.get(row);
        if (!split) {
          const { groupTiming: _timing, ...rest } = row;
          untimed.set(row, (split = rest));
        }
        return split;
      };
      specByWorkout.set(record.workoutNum, dayRowFor);
    }
    const dayRow = dayRowFor(record.lift);
    return dayRow ? { spec: dayRow, ownDay: true } : { spec: programSpecFor(record.lift), ownDay: false };
  };

  // The rule a record follows, or why it has none. Without progression settings a row resolves
  // from its own `progression` alone, and a lift with no row has nothing to follow.
  const lookup = options.progression ? progressionLookup(options.progression) : undefined;
  const resolveRule = (
    lift: string,
    spec: LiftingProgramSpec | undefined,
    ownDay: boolean,
  ): Rule | SkippedLift['reason'] => {
    if (!spec && !lookup) return 'no-program-spec';
    const resolved: ResolvedProgression = lookup ? lookup.resolve(lift, spec) : resolveProgression(spec, null, null, null);
    const target = spec ? spec.reps : resolved.repsHigh;
    if (target === null && NEEDS_TARGET.has(resolved.type)) return 'no-target-reps';
    // A work/rest row (#2150) does its timing's rounds, each its top set, whatever its `sets`, and
    // has no last-set plan on a clock: every round reaching the top set's reps is what moves it.
    const workRest = spec?.groupTiming?.kind === 'workrest' ? spec.groupTiming : undefined;
    return {
      type: resolved.type,
      weekType: spec?.weekType ?? 'training',
      sets: workRest ? workRest.rounds : spec?.sets,
      target,
      // Every round of a work/rest row is planned alike, as its top set (#2150), so round 1 leads.
      topSet: spec && !workRest ? topSetNum(spec) : 1,
      targetFor: (setNum) => (spec ? setRepsTarget(spec, workRest ? topSetNum(spec) : setNum) : target ?? 0),
      increment: resolved.increment,
      loadShare: spec?.loadPct ?? 1,
      holdsMax: spec?.holdsMax === true,
      // Only the day's own row plans its last set (#1740): a fallback row's plan is another day's.
      lastSet: ownDay && spec?.lastSet && !workRest ? { plan: spec.lastSet, increment: spec.increment } : undefined,
      cap: ownDay && spec?.groupTiming?.kind === 'cap' ? spec.groupTiming : undefined,
    };
  };
  // Resolved once per spec row, lift name and whether the row is the record's own day's, not once
  // per record (as #983 did for the lookups). One row can be a day's own for its records and the
  // fallback for an added lift's, and only the first carries its last-set plan (#1740).
  const rules = new Map<LiftingProgramSpec | undefined, Map<string, Rule | SkippedLift['reason']>>();
  const ruleFor = (
    record: LiftRecord,
    { spec, ownDay }: { spec: LiftingProgramSpec | undefined; ownDay: boolean },
  ): Rule | SkippedLift['reason'] => {
    let byLift = rules.get(spec);
    if (!byLift) rules.set(spec, (byLift = new Map()));
    const key = `${ownDay ? 'day' : 'fallback'}:${record.lift}`;
    let rule = byLift.get(key);
    if (rule === undefined) byLift.set(key, (rule = resolveRule(record.lift, spec, ownDay)));
    return rule;
  };

  // A density zone is compared with the last zone before it on the same program day (the same
  // in-week offset) under the same cap (#2065): the newest earlier workout among `workouts` whose
  // sets ran under a capped row of that length.
  const previousZone = (
    record: LiftRecord,
    rule: Rule,
    workouts: Iterable<number>,
    setsIn: (workoutNum: number) => LiftRecord[],
  ): LiftRecord[] | undefined => {
    const offset = days[record.workoutNum - 1]?.offset;
    if (offset === undefined || !rule.cap) return undefined;
    let best: number | undefined;
    for (const w of workouts) {
      if (w >= record.workoutNum || (best !== undefined && w <= best) || days[w - 1]?.offset !== offset) continue;
      const first = setsIn(w)[0];
      const prior = first && ruleFor(first, specFor(first));
      if (prior && typeof prior !== 'string' && prior.type === 'density' && prior.cap?.seconds === rule.cap.seconds) {
        best = w;
      }
    }
    return best === undefined ? undefined : setsIn(best);
  };

  // A wave ends with the last spec week that plans the lift, once per pass through the spec's weeks
  // (#1211), so a lift the final week leaves out still moves. A percent_wave set in that week marks
  // its pass.
  const specWeeks = baseSpecMesocycleWeeks(programSpec);
  const lastSpecWeek = new Map<string, number>();
  // A row that holds the max ends no wave (#1527), so it can't be the week that ends one either.
  for (const row of programSpec) {
    if (row.holdsMax === true) continue;
    const id = liftIdFor(row.lift);
    lastSpecWeek.set(id, Math.max(lastSpecWeek.get(id) ?? 0, row.week));
  }
  const waveOf = (record: LiftRecord, spec: LiftingProgramSpec): number | undefined => {
    const day = days[record.workoutNum - 1];
    const last = lastSpecWeek.get(liftIdFor(record.lift)) ?? lastSpecWeek.get(liftIdFor(spec.lift));
    if (!day || specWeeks === 0 || mesocycleWeekForProgramWeek(day.week, specWeeks) !== last) return undefined;
    return Math.ceil(day.week / specWeeks);
  };
  // Each max's wave bumps, keyed by pass (or `off` for the macrocycle's end off-program), with the
  // first and last set that ends the wave.
  type WaveBumps = Map<number | 'off', { first: Date; last: Date; increment: number }>;
  const time = (date: Date) => new Date(date).getTime();
  const noteWave = (bumps: WaveBumps, record: LiftRecord, spec: LiftingProgramSpec | undefined, rule: Rule) => {
    if (rule.holdsMax || rule.type !== 'percent_wave' || rule.weekType === 'test') return;
    const key = spec ? waveOf(record, spec) : options.endOfMacrocycle ? 'off' : undefined;
    if (key === undefined) return;
    const seen = bumps.get(key);
    if (!seen) {
      bumps.set(key, { first: record.date, last: record.date, increment: rule.increment });
      return;
    }
    if (time(record.date) < time(seen.first)) seen.first = record.date;
    if (time(record.date) > time(seen.last)) Object.assign(seen, { last: record.date, increment: rule.increment });
  };
  // The bumps in date order, each applied once. A pass bumps a max older than the first set that
  // ends it, so recalculating midway through the wave's last week and again after it moves the max
  // once. The macrocycle's end bumps a max older than its last set, so a re-run is a no-op.
  const applyWaves = (bumps: WaveBumps | undefined, max: { weight: number; dateUpdated: Date } | undefined) => {
    if (!bumps || !max) return;
    const ordered = [...bumps.entries()].sort(([, a], [, b]) => time(a.last) - time(b.last));
    for (const [key, { first, last, increment }] of ordered) {
      if (time(key === 'off' ? last : first) <= time(max.dateUpdated)) continue;
      max.weight += increment;
      max.dateUpdated = last;
    }
  };

  // A session's sets need every set of that lift in the same workout, best attempt first.
  // Grouped once, lazily, on the first such set: each group keeps input order and is sorted by
  // setNum descending once — a stable sort of the input-ordered group is exactly what filtering
  // then sorting the whole list per record produced, without re-walking it for every final set.
  // Keyed by the max a set reads, so sets count as one lift exactly when they share a max.
  let setsByMaxAndWorkout: Map<TrainingMax, Map<number, LiftRecord[]>> | null = null;
  const setsFor = (max: TrainingMax, workoutNum: number): LiftRecord[] => {
    if (setsByMaxAndWorkout === null) {
      setsByMaxAndWorkout = new Map();
      for (const r of progressed) {
        const recordMax = maxFor(r.lift);
        if (!recordMax) continue;
        let byWorkout = setsByMaxAndWorkout.get(recordMax);
        if (!byWorkout) {
          byWorkout = new Map();
          setsByMaxAndWorkout.set(recordMax, byWorkout);
        }
        const group = byWorkout.get(r.workoutNum);
        if (group) group.push(r);
        else byWorkout.set(r.workoutNum, [r]);
      }
      for (const byWorkout of setsByMaxAndWorkout.values()) {
        for (const group of byWorkout.values()) group.sort((a, b) => b.setNum - a.setNum);
      }
    }
    return setsByMaxAndWorkout.get(max)?.get(workoutNum) ?? [];
  };
  /** The workouts with a set of `max`, once `setsFor` has grouped them. */
  const workoutsFor = (max: TrainingMax): Iterable<number> => {
    setsFor(max, 0);
    return setsByMaxAndWorkout?.get(max)?.keys() ?? [];
  };

  const liftWaves = new Map<TrainingMax, WaveBumps>();
  progressed.forEach((record) => {
    const liftName = record.lift;
    const currentMax = maxFor(liftName);
    if (!currentMax) return skip(liftName, 'no-training-max');

    const row = specFor(record);
    const { spec } = row;
    const rule = ruleFor(record, row);
    if (typeof rule === 'string') return skip(liftName, rule);

    let bumps = liftWaves.get(currentMax);
    if (!bumps) liftWaves.set(currentMax, (bumps = new Map()));
    noteWave(bumps, record, spec, rule);

    const next = proposedMax(
      record,
      rule,
      currentMax,
      () => setsFor(currentMax, record.workoutNum),
      () => previousZone(record, rule, workoutsFor(currentMax), (w) => setsFor(currentMax, w)),
      startWeights.get(currentMax),
    );
    if (!next) return;
    if (next.weight < currentMax.weight) {
      flagged.push({ lift: currentMax.lift, currentWeight: currentMax.weight, proposedWeight: next.weight });
    } else {
      currentMax.weight = next.weight;
      currentMax.dateUpdated = next.date;
    }
  });
  for (const [max, bumps] of liftWaves) applyWaves(bumps, max);

  // A set with an `own` modification moves that modification's max under the same gates, and needs
  // no lift max (#1153). With no own max yet, its first qualifying set creates one. It follows its
  // lift's resolved progression.
  const ownMaxes = new Map<string, ModificationMax>(
    options.modificationMaxes.map((m) => [m.modificationId, { ...m }]),
  );
  const ownSets = liftRecords.flatMap((r) => {
    const target = canMoveAMax(r) && !r.holdsMax ? targetOf(r, options.modificationModes) : undefined;
    return typeof target === 'object' ? [{ record: r, id: target.own }] : [];
  });
  // A session's sets of one own max in one workout, best attempt first. Few sets carry an own
  // modification, so this filters per set rather than grouping up front.
  const ownSetsFor = (id: string, workoutNum: number): LiftRecord[] =>
    ownSets
      .filter((s) => s.id === id && s.record.workoutNum === workoutNum)
      .map((s) => s.record)
      .sort((a, b) => b.setNum - a.setNum);

  const ownWaves = new Map<string, WaveBumps>();
  ownSets.forEach(({ record, id }) => {
    const row = specFor(record);
    const { spec } = row;
    const rule = ruleFor(record, row);
    if (typeof rule === 'string') return skip(record.lift, rule);

    let bumps = ownWaves.get(id);
    if (!bumps) ownWaves.set(id, (bumps = new Map()));
    noteWave(bumps, record, spec, rule);

    const current = ownMaxes.get(id);
    const next = proposedMax(
      record,
      rule,
      current,
      () => ownSetsFor(id, record.workoutNum),
      () =>
        previousZone(record, rule, new Set(ownSets.filter((s) => s.id === id).map((s) => s.record.workoutNum)), (w) =>
          ownSetsFor(id, w),
        ),
      ownStartWeights.get(id),
    );
    if (!next) return;
    if (!current) {
      ownMaxes.set(id, { modificationId: id, weight: next.weight, dateUpdated: next.date });
    } else if (next.weight < current.weight) {
      flagged.push({ lift: record.lift, currentWeight: current.weight, proposedWeight: next.weight, modificationId: id });
    } else {
      current.weight = next.weight;
      current.dateUpdated = next.date;
    }
  });
  // An own max not created yet has nothing for a wave to move.
  for (const [id, bumps] of ownWaves) applyWaves(bumps, ownMaxes.get(id));

  return { maxes: newMaxes, flagged, skipped, modificationMaxes: [...ownMaxes.values()] };
}

/**
 * A set's weight read as a training max. A row with a load percentage planned its sets at that
 * share of the max (#1526), so a set's weight stands for the max divided by it. That is an
 * estimate, so it floors to the increment (docs/standards/training-max-precision.md); without a
 * load percentage (`loadShare` 1) it is the weight itself. Rounded to 6 places first, so float
 * error (21 / 0.7 = 30.000000000000004, or just under) can't floor a whole increment away.
 * Finish workout's reset offer reads a set the same way (#1580).
 */
export function setWeightAsMax(weight: number, loadShare: number, increment: number): number {
  return loadShare === 1 ? weight : floorToIncrement(Math.round((weight / loadShare) * 1e6) / 1e6, increment);
}

/**
 * The max after a set at `weight` reached its target: the one whose plan is `weight` plus one
 * increment. Without a load percentage (`loadShare` 1) that is the sum. With one, a row plans its
 * share of the max rounded to the increment (`MROUND`), so this is the smallest multiple of the
 * increment whose share rounds to the next weight. Reading `weight` back with
 * {@link setWeightAsMax}, which floors, and adding the increment to that could return the max the
 * set was planned from, so a light lift never progressed (#1840). It rounds up where an estimate
 * floors (docs/standards/training-max-precision.md): the weight planned from it is still exactly
 * one increment heavier. Rounded to 6 places first, as {@link setWeightAsMax} is. The last step
 * checks the planner's own arithmetic: 175 × 0.7 is 122.49999999999999, which rounds down, so
 * that max would plan the old weight.
 *
 * A weight off the increment is first rounded to it, as the planned weight was: 20 kg loaded for a
 * planned 45 lb logs as 44.09, and the next weight after that is 50, not the 45 already planned.
 */
export function progressedMax(weight: number, loadShare: number, increment: number): number {
  if (loadShare === 1 || increment <= 0) return setWeightAsMax(weight, loadShare, increment) + increment;
  const lifted = MROUND(weight, increment);
  const steps = (lifted + increment / 2) / loadShare / increment;
  const max = Math.ceil(Math.round(steps * 1e6) / 1e6) * increment;
  return MROUND(max * loadShare, increment) > lifted ? max : max + increment;
}

/** Reps that count toward a zone: a set logged after the cap ran out (#2066) doesn't. */
function zoneReps(sets: readonly LiftRecord[]): number {
  return sets.reduce((sum, s) => (s.overTime ? sum : sum + s.reps), 0);
}

/** A zone's total must beat the last zone's by this share before the max rises (#2065). */
const DENSITY_GAIN = 0.2;

/**
 * The max after a density zone met its bar (#2065), by Charles Staley's rule: the lesser of 5% of
 * the max and 5 lb, floored to the increment so the planned weight stays loadable, and never less
 * than one increment, so a zone that met the bar always moves it. The max itself was known, so it
 * isn't rounded (docs/standards/training-max-precision.md); only the raise is.
 */
export function densityRaisedMax(max: number, increment: number): number {
  const raise = Math.min(max * 0.05, 5);
  const loadable = increment > 0 ? floorToIncrement(Math.round(raise * 1e6) / 1e6, increment) : raise;
  return roundToDisplay(max + Math.max(loadable, increment));
}

/**
 * The max a capped group member's zone sets under `density` (#2065), or undefined. A zone is the
 * member's sets in one workout; it decides once, on its last-numbered set (`sessionSets` is best
 * attempt first). It moves the max when its reps, leaving out sets logged after the cap, beat the
 * last zone's on the same program day under the same cap by {@link DENSITY_GAIN} or more. A first
 * zone, or one after a zone with no counted reps, moves nothing, and nor does a zone older than the
 * max, so a recalculation doesn't raise it twice.
 */
function densityMax(
  record: LiftRecord,
  rule: Rule,
  current: { weight: number; dateUpdated: Date } | undefined,
  sets: LiftRecord[],
  previousZone: () => LiftRecord[] | undefined,
): { weight: number; date: Date } | undefined {
  if (!current || !rule.cap || sets[0] !== record) return undefined;
  const date = sets.reduce((latest, s) => (new Date(s.date).getTime() > new Date(latest).getTime() ? s.date : latest), record.date);
  if (new Date(date).getTime() <= new Date(current.dateUpdated).getTime()) return undefined;
  const previous = previousZone();
  const before = previous ? zoneReps(previous) : 0;
  if (before === 0 || zoneReps(sets) < before * (1 + DENSITY_GAIN)) return undefined;
  return { weight: densityRaisedMax(current.weight, rule.increment), date };
}

/**
 * The set number that decides a training week, or undefined until the planned top set is logged:
 * the heaviest of the session's sets, the planned top set among equals. A heavier set than the
 * planned top one is a workout logged in an earlier set order (#1819).
 */
function decidingSetNum(sets: LiftRecord[], plannedTop: number): number | undefined {
  const top = sets.find((s) => s.setNum === plannedTop);
  if (!top) return undefined;
  const heavier = sets.filter((s) => totalLoadOf(s) > totalLoadOf(top));
  if (heavier.length === 0) return plannedTop;
  const heaviest = Math.max(...heavier.map(totalLoadOf));
  return Math.min(...heavier.filter((s) => totalLoadOf(s) === heaviest).map((s) => s.setNum));
}

/**
 * A set's weight in the terms its max is in (#1613): the logger stores a bodyweight lift's set as
 * the added load and records the body weight it subtracted, so that is added back.
 */
function totalLoadOf(record: LiftRecord): number {
  return record.loggedBodyWeight === undefined ? record.weight : roundToDisplay(record.weight + record.loggedBodyWeight);
}

/**
 * The share of the max `set` was planned at. That is the row's load share, unless the set's
 * `plannedWeight` shows it was planned at the whole max: a built-in row that gained a load share
 * (#1852) reads sets logged before the change under the new share, so a set planned and lifted at
 * the max of 100 read as a max of about 143, progressed it to 150, and flagged the next, shared
 * session's max as a reduction (#1855). A plan within half an increment of a max it could have
 * been planned from, and not of the share the row plans of that max, was at the whole max. Those
 * maxes are the one the recalculation started from, which every session of the macrocycle was
 * planned from, and the one it has reached. A bodyweight set's plan is its added load, not the
 * total its max is in, so it keeps the row's share, as does a set logged with no plan.
 */
function shareSetWasPlannedAt(set: LiftRecord, rule: Rule, maxes: ReadonlyArray<number | undefined>): number {
  const planned = set.plannedWeight;
  if (rule.loadShare === 1 || planned === undefined || set.loggedBodyWeight !== undefined) return rule.loadShare;
  const near = (weight: number) => Math.abs(planned - weight) < rule.increment / 2;
  const atWholeMax = (max: number | undefined) =>
    max !== undefined && near(max) && !near(MROUND(max * rule.loadShare, rule.increment));
  return maxes.some(atWholeMax) ? 1 : rule.loadShare;
}

/**
 * The max `record` would set under its rule, or undefined when it sets none.
 * `current` is the max it moves: undefined for an own max not created yet, which any qualifying set
 * is newer than. `sessionSets` gives that max's sets in the record's workout, best attempt first.
 * `startWeight` is that max before the recalculation moved it, which the sets were planned from.
 */
function proposedMax(
  record: LiftRecord,
  rule: Rule,
  current: { weight: number; dateUpdated: Date } | undefined,
  sessionSets: () => LiftRecord[],
  previousZone: () => LiftRecord[] | undefined,
  startWeight: number | undefined,
): { weight: number; date: Date } | undefined {
  const plannedFrom = [startWeight, current?.weight];
  const newer = (date: Date) =>
    !current || new Date(date).getTime() > new Date(current.dateUpdated).getTime();

  // A deload moves no max, nor does a row set not to (#1527), whatever its week or type.
  if (rule.weekType === 'deload' || rule.holdsMax) return undefined;

  if (rule.weekType === 'test') {
    // Only process when we see the final set, then walk backwards to find the best
    // unaffected set (in case the final set was flagged as abnormal).
    if (record.setNum !== rule.sets) return undefined;
    const candidate = sessionSets().find((r) => r.reps > 0 && !isAbnormal(r.notes));
    if (!candidate || !newer(candidate.date)) return undefined;
    const share = shareSetWasPlannedAt(candidate, rule, plannedFrom);
    return { weight: setWeightAsMax(totalLoadOf(candidate), share, rule.increment), date: candidate.date };
  }

  if (rule.type === 'density') return densityMax(record, rule, current, sessionSets(), previousZone);

  // training week: the top set decides, for the types a set moves (not manual, percent_wave or rpe).
  // That is the planned top set (set 1, or the last of an ascending row, #1819), unless a heavier set
  // was logged: then the workout was logged in an earlier set order, and its heaviest set decides.
  if (!NEEDS_TARGET.has(rule.type)) return undefined;
  if (rule.target === null || !newer(record.date)) return undefined;
  if (record.setNum !== decidingSetNum(sessionSets(), rule.topSet)) return undefined;
  // A set reaches its own target (#1819) by its first stage's reps; its later stages never count on
  // their own. The deciding set is held to the planned top set's target.
  const reached = (s: LiftRecord) => s.reps >= rule.targetFor(s.setNum === record.setNum ? rule.topSet : s.setNum);
  if (rule.type === 'amrap_gated') {
    if (!reached(record)) return undefined;
  } else {
    // linear and double: every set of the session reaches its target, and none is missing.
    const sets = sessionSets();
    if (sets.length < (rule.sets ?? 1) || !sets.every(reached)) return undefined;
  }
  // Under a stage rule of `all`, for every type above, the row's last working set must also have
  // been logged with its planned stages done (#1740).
  if (rule.lastSet && !sessionMeetsLastSetPlan(sessionSets(), rule.lastSet.plan, rule.sets, rule.lastSet.increment)) {
    return undefined;
  }
  const updatedWeight = progressedMax(totalLoadOf(record), shareSetWasPlannedAt(record, rule, plannedFrom), rule.increment);
  if (typeof updatedWeight !== "number" || isNaN(updatedWeight)) {
    throw new Error(`Updated weight for ${record.lift} is not a valid number: ${updatedWeight}`);
  }
  return { weight: updatedWeight, date: record.date };
}
