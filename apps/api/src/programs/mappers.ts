import {
  AppliedLiftOverrides,
  LiftOccurrence,
  MacrocycleDashboard,
  LiftRecord,
  LiftingProgramSpec,
  MissingTrainingMax,
  ModificationMax,
  PlannedLift,
  StrengthGoalEntry,
  TrainingMax,
  TrainingMaxHistoryEntry,
  buildLiftRecordId,
  complexIdOf,
  MAX_LIFT_OCCURRENCE,
  MAX_SET_OCCURRENCE,
  isSameLift,
  liftIdFor,
  liftOccurrenceKey,
  withComplex,
  withHoldsMax,
  withOverTime,
  withOccurrence,
  withPlannedWeight,
  withLoggedBodyWeight,
  withSetStructure,
  normalizeAmrap,
  noScheduleWorkoutDateUTC,
  chosenMacrocycleLengthWeeks,
  programLengthWeeks,
  programWorkoutKeys,
  toIsoDate,
  weekTypeForDate,
} from '@lifting-logbook/core';
import {
  MacrocycleDashboardResponse,
  MacrocyclePlanResponse,
  MacrocycleStatus,
  MacrocycleSummaryResponse,
  MacrocycleWeekSummary,
  LiftModificationRef,
  LiftOverrideResponse,
  LiftRecordResponse,
  LoggedSetCountResponse,
  LiftingProgramSpecResponse,
  MissingTrainingMaxResponse,
  ModificationMaxResponse,
  SetResponse,
  StrengthGoalResponse,
  TrainingMaxHistoryEntryResponse,
  TrainingMaxResponse,
  WeekNumber,
  WeekType,
  WorkoutLiftResponse,
  WorkoutResponse,
  WorkoutSummary,
} from '@lifting-logbook/types';
import { MacrocyclePlanResult } from '../ports/IMacrocyclePlanningAgent';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { ScheduledWorkout } from '../ports/IMacrocycleScheduledWorkoutRepository';
import { LoggedSetCount } from '../ports/ILiftRecordRepository';
import { LiftOverride } from '../ports/IWorkoutLiftOverrideRepository';

// All API date fields are emitted as `YYYY-MM-DD` in UTC. Domain `Date`
// values must be stored as UTC midnight; adapters parsing external sources
// (e.g. Sheets) are responsible for normalizing before the mapper runs.

/** `status` is the row's status as it reads today (`statusAsRead`), not as stored. */
export const toMacrocycleSummaryResponse = (
  row: MacrocycleRow,
  current: boolean,
  status: MacrocycleStatus,
): MacrocycleSummaryResponse => ({
  id: row.id,
  macrocycleNum: row.macrocycleNum,
  startDate: toIsoDate(row.startDate),
  endDate: row.endDate ? toIsoDate(row.endDate) : null,
  status,
  origin: row.origin,
  current,
  unmatched: row.unmatched,
  ...(row.lengthWeeks !== null && { lengthWeeks: row.lengthWeeks }),
});

/** The response's `lengthWeeks`: the length chosen for the macrocycle whose spec this is (#2675). */
const chosenLength = (spec: ReadonlyArray<{ macrocycleLengthWeeks?: number }>): { lengthWeeks?: number } => {
  const lengthWeeks = chosenMacrocycleLengthWeeks(spec);
  return lengthWeeks === undefined ? {} : { lengthWeeks };
};

export const toStrengthGoalResponse = (g: StrengthGoalEntry): StrengthGoalResponse => ({
  lift: g.lift,
  goalType: g.goalType,
  ...(g.target !== undefined && { target: g.target }),
  unit: g.unit,
  ...(g.ratio !== undefined && { ratio: g.ratio }),
  updatedAt: toIsoDate(g.updatedAt),
});

export const toTrainingMaxResponse = (m: TrainingMax): TrainingMaxResponse => ({
  lift: m.lift,
  weight: m.weight,
  unit: 'lbs',
  dateUpdated: toIsoDate(m.dateUpdated),
});

/**
 * `dismissed` comes from the lifter's dismissals, which the core list knows nothing of (#1246).
 * `names` is lift id → name, built-in and custom (`liftNamesFor`); a stored value it lacks shows as is.
 */
export const toMissingTrainingMaxResponse = (
  m: MissingTrainingMax,
  dismissed: boolean,
  names: ReadonlyMap<string, string>,
): MissingTrainingMaxResponse => ({
  lift: m.lift,
  name: names.get(m.lift) ?? m.lift,
  liftId: m.liftId,
  lastLoggedDate: toIsoDate(m.lastLoggedDate),
  setCount: m.setCount,
  estimate: m.estimate && {
    weight: m.estimate.weight,
    unit: 'lbs',
    from: { date: toIsoDate(m.estimate.from.date), weight: m.estimate.from.weight, reps: m.estimate.from.reps },
  },
  dismissed,
});

export const toModificationMaxResponse = (m: ModificationMax): ModificationMaxResponse => ({
  modificationId: m.modificationId,
  weight: m.weight,
  unit: 'lbs',
  dateUpdated: toIsoDate(m.dateUpdated),
});

export const toTrainingMaxHistoryEntryResponse = (
  e: TrainingMaxHistoryEntry,
): TrainingMaxHistoryEntryResponse => ({
  id: e.id,
  lift: e.lift,
  weight: e.weight,
  unit: 'lbs',
  date: toIsoDate(e.date),
  isPR: e.isPR,
  source: e.source,
  goalMet: e.goalMet,
});

/**
 * A set's modifications as its response names them, left out when there are none. An id with no
 * name has lost its row to a delete racing a log, so it is not named; `modificationNamesFor` logs it.
 */
const modificationRefs = (
  r: LiftRecord,
  names: ReadonlyMap<string, string>,
): { modifications?: LiftModificationRef[] } => {
  const refs = (r.modifications ?? []).flatMap((id) => {
    const name = names.get(id);
    if (name === undefined) return [];
    const amount = r.modificationAmounts?.[id];
    return [amount === undefined ? { id, name } : { id, name, amount }];
  });
  return refs.length > 0 ? { modifications: refs } : {};
};

/** `modificationNames` comes from `modificationNamesFor`. */
export const toLiftRecordResponse = (
  r: LiftRecord,
  modificationNames: ReadonlyMap<string, string>,
): LiftRecordResponse => ({
  id: buildLiftRecordId(r.program, r),
  program: r.program,
  macrocycleNum: r.macrocycleNum,
  workoutNum: r.workoutNum,
  date: toIsoDate(r.date),
  lift: r.lift,
  ...withOccurrence(r.occurrence),
  setNum: r.setNum,
  weight: r.weight,
  reps: r.reps,
  notes: r.notes,
  ...modificationRefs(r, modificationNames),
  ...withComplex(r.complex, r.complexRound),
  ...withHoldsMax(r.holdsMax),
  ...withOverTime(r.overTime),
  ...withPlannedWeight(r.plannedWeight),
  ...withLoggedBodyWeight(r.loggedBodyWeight),
  ...withSetStructure(r.setGroup, r.setStyle, r.stages),
});

export const toLiftingProgramSpecResponse = (
  s: LiftingProgramSpec,
): LiftingProgramSpecResponse => ({
  week: s.week,
  lift: s.lift,
  order: s.order,
  offset: s.offset,
  increment: s.increment,
  sets: s.sets,
  reps: s.reps,
  amrap: normalizeAmrap(s.amrap),
  warmUpPct: s.warmUpPct,
  wtDecrementPct: s.wtDecrementPct,
  activation: s.activation,
  ...(s.progression !== undefined && { progression: s.progression }),
  ...(s.repsLow !== undefined && { repsLow: s.repsLow }),
  ...(s.loadPct != null && { loadPct: s.loadPct }),
  ...(s.holdsMax === true && { holdsMax: true }),
  ...(s.group != null && { group: s.group }),
  ...(s.groupTiming != null && { groupTiming: s.groupTiming }),
  ...(s.lastSet != null && { lastSet: s.lastSet }),
  ...(s.weekType !== undefined && s.weekType !== 'training' && { weekType: s.weekType }),
  ...(s.modifications !== undefined && s.modifications.length > 0 && { modifications: s.modifications }),
  ...(s.ascending === true && { ascending: true }),
  ...(s.setReps != null && s.setReps.length > 0 && { setReps: [...s.setReps] }),
  ...(s.warmUpBasis === 'training_max' && { warmUpBasis: 'training_max' as const }),
  ...(s.lengthWeeks !== undefined && { lengthWeeks: s.lengthWeeks }),
});

/**
 * Maps a MacrocycleDashboard to a MacrocycleDashboardResponse with no schedule data.
 * Used when no scheduled workouts exist (no-schedule mode).
 *
 * `currentWeekType` is passed explicitly because it is derived at request time
 * via `weekTypeForDate(program, dashboard.macrocycleDate, programSpec, dates)`, not stored on the
 * dashboard model.
 */
export const toMacrocycleDashboardResponse = (
  d: MacrocycleDashboard,
  currentWeekType: WeekType,
  dateOverrides: Record<number, string> = {},
  skippedWorkoutNums: number[] = [],
  completedWorkoutNums: number[] = [],
  liftOverrides: Record<number, LiftOverrideResponse[]> = {},
  loggedSetCounts: LoggedSetCountResponse[] = [],
  loggedDates: Record<number, string> = {},
): MacrocycleDashboardResponse => ({
  program: d.program,
  macrocycleNum: d.macrocycleNum,
  macrocycleStartDate: toIsoDate(d.macrocycleDate),
  weeks: [],
  currentWeekType,
  dateOverrides,
  loggedDates,
  skippedWorkoutNums,
  completedWorkoutNums,
  liftOverrides,
  loggedSetCounts,
});

/**
 * The response for a macrocycle that has just started, from what the start returns. It has no
 * rescheduled workouts yet, so its week type comes from its scheduled dates alone.
 */
export const toStartedMacrocycleResponse = (started: {
  dashboard: MacrocycleDashboard;
  programSpec: LiftingProgramSpec[];
  scheduledWorkouts: ScheduledWorkout[];
}): MacrocycleDashboardResponse =>
  ({
    ...toMacrocycleDashboardResponse(
      started.dashboard,
      weekTypeForDate(started.dashboard.program, started.dashboard.macrocycleDate, started.programSpec, {
        scheduled: started.scheduledWorkouts,
        overrides: new Map(),
      }),
    ),
    ...chosenLength(started.programSpec),
  });

/**
 * What {@link buildMacrocycleDashboardResponse} builds a response from besides the
 * dashboard row. Named rather than positional, like {@link WorkoutResponseOptions}
 * (#750), so the collections can't be transposed at the call site.
 */
export interface MacrocycleDashboardInputs {
  /**
   * The program's stored spec. The macrocycle's workouts are numbered from it inside the
   * builder (`programWorkoutKeys(d.program, spec)`), so a caller can't hand it some
   * other numbering (#1023).
   */
  spec: ReadonlyArray<{ week: WeekNumber; offset: number; macrocycleLengthWeeks?: number }>;
  /** The macrocycle's scheduled rows; empty in no-schedule mode. */
  scheduled: readonly ScheduledWorkout[];
  /** Rescheduled dates, by `workoutNum`. */
  overrides: ReadonlyMap<number, Date>;
  /** `workoutNum`s with at least one logged lift record. */
  completedWorkoutNums: ReadonlySet<number>;
  /** `workoutNum`s explicitly skipped. */
  skippedNums?: ReadonlySet<number> | undefined;
  /** `workoutNum`s finished with Finish workout or End workout (#2850, #3395). */
  endedNums?: ReadonlySet<number> | undefined;
  /** Each workout's lift overrides, by `workoutNum`, in the order each was last written (#1019). */
  liftOverrides?: ReadonlyMap<number, readonly LiftOverride[]> | undefined;
  /** The macrocycle's logged sets, counted per workout and stored lift occurrence (#1019). */
  loggedSetCounts?: readonly LoggedSetCount[] | undefined;
}

/**
 * Builds a MacrocycleDashboardResponse. The per-workout metadata covers the whole macrocycle
 * in both modes; `weeks` is empty with no schedule.
 *
 * With a schedule, `weeks` lists every workout of the program under its program
 * week. Workouts are numbered by `programWorkoutKeys`, as in the Macrocycle Dashboard
 * grid and the workout endpoint, and the week is also the one the plan page's
 * phases count. Each workout is dated by its override, else the date its schedule
 * gave it, else the spec-relative date the grid and the endpoint give a day with no
 * scheduled row; macrocycles scheduled before #1023 with fewer days a week than their
 * program have such days. A scheduled row supplies only a date, never a week:
 * rows saved before #1023 carry the schedule's calendar week, and a row past the
 * program's last day dates no workout, so it is left out. A week is completed when
 * every workout in it has at least one lift record or is explicitly skipped.
 */
export function buildMacrocycleDashboardResponse(
  d: MacrocycleDashboard,
  currentWeekType: WeekType,
  inputs: MacrocycleDashboardInputs,
): MacrocycleDashboardResponse {
  const { spec, scheduled, overrides, completedWorkoutNums, skippedNums = new Set<number>() } = inputs;
  const liftOverrides: Record<number, LiftOverrideResponse[]> = {};
  for (const [workoutNum, list] of inputs.liftOverrides ?? []) {
    liftOverrides[workoutNum] = list.map(toDashboardLiftOverride);
  }
  // One row per workout, lift, occurrence and inComplex, so this order is total.
  const loggedSetCounts: LoggedSetCountResponse[] = [];
  // The first day each workout was logged on, as `toWorkoutResponse` dates it (#2464).
  const loggedDates: Record<number, string> = {};
  for (const { firstDate, ...count } of [...(inputs.loggedSetCounts ?? [])].sort(
    (a, b) =>
      a.workoutNum - b.workoutNum ||
      a.lift.localeCompare(b.lift) ||
      a.occurrence - b.occurrence ||
      Number(a.inComplex) - Number(b.inComplex),
  )) {
    loggedSetCounts.push(count);
    const day = toIsoDate(firstDate);
    const first = loggedDates[count.workoutNum];
    if (first === undefined || day < first) loggedDates[count.workoutNum] = day;
  }
  // Per-workout metadata for the whole macrocycle, surfaced top-level so the macrocycle
  // dashboard can render every tiled workout's status without a per-workout fetch
  // (issue #740). Populated identically in both modes; only `weeks` differs.
  const dateOverrides: Record<number, string> = {};
  for (const [workoutNum, date] of overrides) {
    dateOverrides[workoutNum] = toIsoDate(date);
  }
  const skippedList = [...skippedNums].sort((a, b) => a - b);
  const completedList = [...completedWorkoutNums].sort((a, b) => a - b);
  const endedWorkoutNums = [...(inputs.endedNums ?? [])].sort((a, b) => a - b);

  if (scheduled.length === 0) {
    return {
      endedWorkoutNums,
      ...toMacrocycleDashboardResponse(
        d,
        currentWeekType,
        dateOverrides,
        skippedList,
        completedList,
        liftOverrides,
        loggedSetCounts,
        loggedDates,
      ),
      ...chosenLength(spec),
    };
  }

  const scheduledDates = new Map(scheduled.map((sw) => [sw.workoutNum, sw.scheduledDate]));
  // Every week of the program is listed, even one it trains no day in (a custom spec
  // can skip one: weeks 1 and 3, say). Empty, it is completed, so a plan-page phase
  // containing it can still complete.
  const weekAcc = new Map<WeekNumber, WorkoutSummary[]>();
  for (let week = 1; week <= programLengthWeeks(d.program, spec); week++) weekAcc.set(week, []);
  programWorkoutKeys(d.program, spec).forEach(({ week, offset }, i) => {
    const workoutNum = i + 1;
    const date =
      overrides.get(workoutNum) ??
      scheduledDates.get(workoutNum) ??
      noScheduleWorkoutDateUTC(d.macrocycleDate, week, offset);
    const workouts = weekAcc.get(week) ?? [];
    workouts.push({ workoutNum, date: toIsoDate(date), skipped: skippedNums.has(workoutNum) });
    weekAcc.set(week, workouts);
  });

  const weeks: MacrocycleWeekSummary[] = [...weekAcc].map(([week, workouts]) => ({
    week,
    workouts,
    completed: workouts.every(
      (w) => completedWorkoutNums.has(w.workoutNum) || skippedNums.has(w.workoutNum),
    ),
  }));

  return {
    program: d.program,
    macrocycleNum: d.macrocycleNum,
    macrocycleStartDate: toIsoDate(d.macrocycleDate),
    weeks,
    ...chosenLength(spec),
    currentWeekType,
    dateOverrides,
    loggedDates,
    skippedWorkoutNums: skippedList,
    completedWorkoutNums: completedList,
    endedWorkoutNums,
    liftOverrides,
    loggedSetCounts,
  };
}

/**
 * How a macrocycle's scheduled rows line up with its program's days (#1023): the rows
 * past the program's last day, which date no workout and which the dashboard leaves
 * out, and how many program days have no row and are dated spec-relatively. A macrocycle
 * scheduled since #1023 has neither, so either one marks a macrocycle scheduled before
 * it, or a program whose days changed mid-macrocycle.
 */
export function scheduleCoverage(
  program: string,
  spec: ReadonlyArray<{ week: WeekNumber; offset: number }>,
  scheduled: readonly ScheduledWorkout[],
): { pastLastDay: number[]; unscheduledDays: number } {
  const dayCount = programWorkoutKeys(program, spec).length;
  const rows = new Set(scheduled.map((sw) => sw.workoutNum));
  let unscheduledDays = 0;
  for (let workoutNum = 1; workoutNum <= dayCount; workoutNum++) {
    if (!rows.has(workoutNum)) unscheduledDays++;
  }
  return {
    pastLastDay: scheduled.map((sw) => sw.workoutNum).filter((n) => n > dayCount),
    unscheduledDays,
  };
}

export const toMacrocyclePlanResponse = (r: MacrocyclePlanResult): MacrocyclePlanResponse => ({
  proposedChanges: r.proposedChanges.map((c) => ({
    lift: c.lift,
    currentWeight: c.currentWeight,
    proposedWeight: c.proposedWeight,
    reasoning: c.reasoning,
  })),
  overallReasoning: r.overallReasoning,
  partial: r.partial,
  ...(r.partialReason !== undefined && { partialReason: r.partialReason }),
});

export const toLiftOverrideResponse = (o: LiftOverride): LiftOverrideResponse => ({
  action: o.action,
  lift: o.lift,
  ...(o.replacedBy !== undefined && { replacedBy: o.replacedBy }),
});

/**
 * An override as the dashboard sends it (#1019): with the occurrences `applyLiftOverrides` needs to
 * replay it, which {@link toLiftOverrideResponse} leaves off.
 */
const toDashboardLiftOverride = (o: LiftOverride): LiftOverrideResponse => ({
  ...toLiftOverrideResponse(o),
  ...(o.occurrence !== undefined && o.occurrence > 0 && { occurrence: o.occurrence }),
  ...(o.replacedByOccurrence !== undefined && { replacedByOccurrence: o.replacedByOccurrence }),
});

export const isValidWorkoutNum = (n: number): boolean =>
  Number.isInteger(n) && n >= 1;

/**
 * The `(week, offset)` workout-day key for a global `workoutNum`, or undefined when
 * `workoutNum` exceeds the program's canonical length. The stored spec is one
 * repeating block, so {@link programWorkoutKeys} first tiles it to the program's
 * canonical length; the `workoutNum` then indexes the ordered `(week, offset)`
 * workout days — the *same* numbering the web Macrocycle Dashboard grid
 * (`buildWorkoutDays`) and schedule generation use, so a card and the workout it
 * opens can never disagree on week, offset, or the spec-relative date derived from
 * them (issues #740, #745), in either mode (#1023). `program` defaults to the
 * base-spec block length for custom / unregistered programs.
 */
export const workoutKeyForWorkoutNum = (
  spec: LiftingProgramSpec[],
  workoutNum: number,
  program = '',
): { week: WeekNumber; offset: number } | undefined =>
  programWorkoutKeys(program, spec)[workoutNum - 1];

/**
 * Optional inputs to {@link toWorkoutResponse}. Collapsed into an options object
 * (issue #750) so call sites pass them by name — the two adjacent `Date` fields
 * (`scheduledDate`, `macrocycleStartDate`) can no longer be transposed without a
 * TypeScript error, the silent-wrong-date failure mode #749 fixed.
 */
export interface WorkoutResponseOptions {
  // Each field is `T | undefined` (not just `T?`): the pre-#750 positional params
  // these replace all accepted `undefined`, and the controller passes values that
  // may be undefined (`overrideDate ?? undefined`, `scheduledDate`, `macrocycleStartDate`,
  // `workoutKey?.offset`). Required under this workspace's `exactOptionalPropertyTypes`.
  /** User override date for the workout; surfaced as `overrideDate` on the response. */
  overrideDate?: Date | undefined;
  /** Spec-derived + override lift list; drives lift ordering, the `planned` flags and `replaces`. */
  plannedLifts?: readonly PlannedLift[] | undefined;
  /** System-assigned scheduled date (schedule mode). */
  scheduledDate?: Date | undefined;
  /** Whether the workout is explicitly skipped. */
  skipped?: boolean | undefined;
  /** Macrocycle start date; anchors the no-schedule spec-relative date. */
  macrocycleStartDate?: Date | undefined;
  /**
   * This workout's `(week, offset)` key offset; feeds the no-schedule date and is
   * emitted as `WorkoutResponse.offset`, so a client can resolve the day's spec
   * rows (issue #1014). `null` states that the program has no day for this
   * workout and is emitted as `null`. Leaving it out states nothing: the field is
   * omitted, which a client treats like an API that predates it.
   */
  offset?: number | null | undefined;
  /**
   * Stored lift occurrence → the planned lift occurrence to group its records under, for
   * `replace` overrides (`applyLiftOverrides`' `renamed`, #1637). Applied while grouping rather
   * than by renaming the records up front, so each set's `id` is built from the record as
   * persisted and still addresses that row for `PATCH /lift-records/:id` (issue #978).
   */
  renamedLifts?: AppliedLiftOverrides['renamed'] | undefined;
  /**
   * Lifts the lifter chose to Combine (#1109): the sets of the occurrences `plannedLifts` no longer
   * lists are listed under the last one it lists, after its own with their set numbers moved up
   * past it, so each number still names one set. A set's `id` is still built from the row as stored.
   */
  combinedLifts?: ReadonlySet<string> | undefined;
  /** The lifts the workout lists twice that the program doesn't plan twice, still unanswered (#1109). */
  duplicateLifts?: readonly string[] | undefined;
  /** The names of the modifications on the records' sets, from `modificationNamesFor`. */
  modificationNames?: ReadonlyMap<string, string> | undefined;
  /**
   * The lifter's complexes' names by id (#1496), so a planned `complex:<id>` slot can take the
   * sets tagged with its complex's name.
   */
  complexNames?: ReadonlyMap<string, string> | undefined;
}

/**
 * Groups a workout's lift records into the WorkoutResponse shape.
 * Caller must validate `workoutNum` with `isValidWorkoutNum` and resolve its day
 * with `workoutKeyForWorkoutNum` (the `week` and `offset` it passes) before invoking.
 *
 * When `plannedLifts` is provided (the spec-derived + override list), lifts are
 * emitted in that order, each keeping its `replaces` (the slot a swap took).
 * Planned-but-unlogged lifts appear with `sets: []` and
 * `planned: true`. Logged lifts not in the planned list are appended with
 * `planned: false`. When `plannedLifts` is omitted, all logged lifts are emitted
 * in record order with `planned: false` (preserves pre-override behaviour).
 *
 * The response `date` is the earliest logged record's date, else `scheduledDate`
 * (schedule mode), else — for a no-schedule unlogged workout — the spec-relative
 * date `macrocycleStart + (week-1)*7 + offset` derived from `macrocycleStartDate` + `offset`
 * (this workout's `(week, offset)` key offset, from `workoutKeyForWorkoutNum`) via
 * the shared {@link noScheduleWorkoutDateUTC}. That is the SAME date the Macrocycle
 * Dashboard card shows (`buildWorkoutDays` calls the same helper), so the card and
 * this detail page can never diverge (issue #745). Omitting `macrocycleStartDate` /
 * `offset` falls back to today only as a defensive last resort (e.g. no macrocycle
 * dashboard), which is what the pre-#745 code always did in no-schedule mode.
 */
export const toWorkoutResponse = (
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  week: WeekNumber,
  records: LiftRecord[],
  options: WorkoutResponseOptions = {},
): WorkoutResponse => {
  const {
    overrideDate,
    plannedLifts,
    scheduledDate,
    skipped = false,
    macrocycleStartDate,
    offset,
    renamedLifts,
    combinedLifts,
    duplicateLifts,
    modificationNames = new Map<string, string>(),
    complexNames,
  } = options;

  // A set logged in a complex (#1496) belongs to the planned slot of that complex, not to its
  // lift's own sets: by the complex's name, as sets name it, and with a round, as the logger
  // writes it. The logger stores the day's n-th complex slot's sets at occurrence
  // `MAX_SET_OCCURRENCE - n` (`complexSetKey`), so a set goes to that slot when it names that
  // slot's complex; any other, such as an imported set, goes to the first slot of its complex.
  // One with no such slot, or no round, stays with its lift.
  //
  // A slot that leaves the plan after its sets were logged moves each later complex down a number,
  // onto the removed slot's rows (#1790). So a slot stores at `n` only while no other complex's
  // logged row sits there; otherwise it takes the lowest number no other complex's rows or slot
  // use, and the logger is told it (`complexSlot`). A row stored at that number reads back to it.
  const complexSlots: { name: string | undefined; lift: string; occurrence: number; storeAt: number }[] = [];
  if (plannedLifts && complexNames) {
    for (const { lift, occurrence = 0 } of plannedLifts) {
      const id = complexIdOf(lift);
      if (id !== undefined) complexSlots.push({ name: complexNames.get(id), lift, occurrence, storeAt: complexSlots.length });
    }
  }
  if (complexSlots.length > 0) {
    // The complex names whose rows each slot number holds.
    const namesAt = new Map<number, Set<string>>();
    for (const r of records) {
      if (!r.complex || r.complexRound == null) continue;
      const at = MAX_SET_OCCURRENCE - (r.occurrence ?? 0);
      namesAt.set(at, (namesAt.get(at) ?? new Set()).add(r.complex));
    }
    const foreignAt = (at: number, name: string | undefined) =>
      [...(namesAt.get(at) ?? [])].some((held) => held !== name);
    // A slot keeps its own place unless another complex's rows are there.
    const stays = complexSlots.map((slot, place) => !foreignAt(place, slot.name));
    const taken = new Set<number>();
    const free = (at: number, place: number, name: string | undefined) =>
      !taken.has(at) && !foreignAt(at, name) && !(at !== place && at < complexSlots.length && stays[at]);
    complexSlots.forEach((slot, place) => {
      if (!stays[place]) {
        // Where its own earlier rounds are, so they stay one block; else the lowest free number.
        const own = [...namesAt.keys()]
          .filter((at) => at >= 0 && MAX_SET_OCCURRENCE - at > MAX_LIFT_OCCURRENCE)
          .sort((a, b) => a - b)
          .find((at) => free(at, place, slot.name));
        let at = own ?? 0;
        while (own === undefined && !free(at, place, slot.name)) at++;
        // Past the complexes' half: `complexSetKey` refuses it, so the card adds no round.
        slot.storeAt = MAX_SET_OCCURRENCE - at > MAX_LIFT_OCCURRENCE ? at : MAX_SET_OCCURRENCE - MAX_LIFT_OCCURRENCE;
      }
      taken.add(slot.storeAt);
    });
  }
  const complexSlotOf = (r: LiftRecord) => {
    if (!r.complex || r.complexRound == null) return undefined;
    const at = MAX_SET_OCCURRENCE - (r.occurrence ?? 0);
    const placed = complexSlots.find((slot) => slot.storeAt === at) ?? complexSlots[at];
    return placed?.name === r.complex ? placed : complexSlots.find((slot) => slot.name === r.complex);
  };

  // A record stored by catalog id, as import stores it, has lost its spelling, so it
  // joins the lift the plan names, or takes that lift's swap (#1118). Keys here are ids,
  // so a record under any other spelling, such as focus work under its catalog name,
  // stays its own lift.
  const renamedById = new Map<string, LiftOccurrence>();
  for (const { from, to } of renamedLifts?.values() ?? []) {
    renamedById.set(liftOccurrenceKey(liftIdFor(from.lift), from.occurrence), to);
  }
  const liftByStoredId = new Map<string, string>();
  for (const { lift } of plannedLifts ?? []) {
    const id = liftIdFor(lift);
    if (!liftByStoredId.has(id)) liftByStoredId.set(id, lift);
  }

  // Logged sets by the lift occurrence they belong to: a lift, and which occurrence
  // of it in this workout (#1027).
  const liftMap = new Map<string, { lift: string; occurrence: number; sets: SetResponse[] }>();
  // A combined lift's sets of the occurrences the plan no longer lists fold into the last one it
  // lists: the plan keeps the occurrences the spec plans, so only the extra ones fold.
  const foldInto = new Map<string, { at: number; kept: Set<number> }>();
  for (const lift of combinedLifts ?? []) {
    const kept = (plannedLifts ?? []).filter((l) => l.lift === lift).map((l) => l.occurrence ?? 0);
    foldInto.set(lift, { at: kept[kept.length - 1] ?? 0, kept: new Set(kept) });
  }
  // A folded set → the occurrence it was stored under, for ordering the merged group.
  const storedOccurrence = new Map<SetResponse, number>();
  const addSet = (lift: string, storedAs: number, set: SetResponse): void => {
    const fold = foldInto.get(lift);
    const folded = fold !== undefined && (storedAs === fold.at || !fold.kept.has(storedAs));
    const occurrence = folded ? fold.at : storedAs;
    if (folded) storedOccurrence.set(set, storedAs);
    const group = liftMap.get(liftOccurrenceKey(lift, occurrence));
    if (group) group.sets.push(set);
    else liftMap.set(liftOccurrenceKey(lift, occurrence), { lift, occurrence, sets: [set] });
  };
  const joining: { stored: LiftOccurrence; to: LiftOccurrence; set: SetResponse }[] = [];
  for (const r of records) {
    const set: SetResponse = {
      // From the record as stored — before the `renamedLifts` regrouping below —
      // so it is the id the persisted row answers to (issue #978).
      id: buildLiftRecordId(r.program, r),
      setNum: r.setNum,
      weight: r.weight,
      reps: r.reps,
      amrap: r.notes.toUpperCase().includes('AMRAP'),
      notes: r.notes,
      ...modificationRefs(r, modificationNames),
      ...withComplex(r.complex, r.complexRound),
      ...withHoldsMax(r.holdsMax),
      ...withOverTime(r.overTime),
      ...withPlannedWeight(r.plannedWeight),
      ...withLoggedBodyWeight(r.loggedBodyWeight),
      ...withSetStructure(r.setGroup, r.setStyle, r.stages),
    };
    const complexSlot = complexSlotOf(r);
    if (complexSlot) {
      // A Combine of a complex planned twice leaves one slot (#1661): a set stored at another
      // slot's occurrence folds into it as its own block, so its rounds and set numbers move past
      // the slot's own below. Blocks past every lift occurrence keep them apart and in slot order.
      const slotIndex = MAX_SET_OCCURRENCE - (r.occurrence ?? 0);
      const elsewhere = complexSlot.storeAt !== slotIndex && foldInto.has(complexSlot.lift);
      addSet(complexSlot.lift, elsewhere ? MAX_SET_OCCURRENCE + slotIndex : complexSlot.occurrence, { ...set, lift: r.lift });
      continue;
    }
    const stored = { lift: r.lift, occurrence: r.occurrence ?? 0 };
    const key = liftOccurrenceKey(stored.lift, stored.occurrence);
    const to = renamedLifts?.get(key)?.to ??
      renamedById.get(key) ?? { lift: liftByStoredId.get(r.lift) ?? r.lift, occurrence: stored.occurrence };
    if (to.lift === stored.lift && to.occurrence === stored.occurrence) addSet(stored.lift, stored.occurrence, set);
    else joining.push({ stored, to, set });
  }
  // A lift lists one set per set number, and clients key on it (#1135). A record that
  // would join a set number the lift already has stays under its stored name, as its own
  // lift, so both rows can still be read and edited: the row under the lift's own name
  // keeps the slot, whichever order they arrive in. A record staying put can take a slot
  // another record meant to join (with swaps `A→B` and `B→C`), so this repeats until nothing
  // moves. It settles because a record staying under its own name can't clash with another
  // there: they would be the same row.
  const slot = (lift: string, occurrence: number, setNum: number) =>
    `${liftOccurrenceKey(lift, occurrence)}|${setNum}`;
  // A combined lift's folded sets are grouped under one occurrence but keep the numbers of the occurrence
  // they're stored at until renumbered below, so that is the slot they hold (#1109).
  const directSlots = [...liftMap.values()].flatMap(({ lift, occurrence, sets }) =>
    sets.map((s) => slot(lift, storedOccurrence.get(s) ?? occurrence, s.setNum)),
  );
  const staying = new Set<(typeof joining)[number]>();
  for (let settled = false; !settled; ) {
    settled = true;
    const slots = new Set(directSlots);
    for (const row of staying) slots.add(slot(row.stored.lift, row.stored.occurrence, row.set.setNum));
    for (const row of joining) {
      if (staying.has(row)) continue;
      const wanted = slot(row.to.lift, row.to.occurrence, row.set.setNum);
      if (slots.has(wanted)) {
        staying.add(row);
        settled = false;
      } else {
        slots.add(wanted);
      }
    }
  }
  for (const row of joining) {
    if (staying.has(row)) {
      addSet(row.stored.lift, row.stored.occurrence, row.set);
    } else {
      // A set joining another lift, not just another spelling of its own, says which lift it moves (#1608).
      const same = isSameLift(row.stored.lift, row.to.lift);
      addSet(row.to.lift, row.to.occurrence, same ? row.set : { ...row.set, storedLift: row.stored.lift });
    }
  }
  // Rows arrive ordered by stored name, so a group joined from two names needs sorting.
  for (const { sets } of liftMap.values()) sets.sort((a, b) => a.setNum - b.setNum);
  if (combinedLifts?.size) {
    for (const { occurrence: at, sets } of liftMap.values()) {
      if (!sets.some((s) => storedOccurrence.has(s))) continue;
      // The occurrence folded into comes first and keeps its numbers; the others follow in order.
      const rank = (s: SetResponse) => {
        const stored = storedOccurrence.get(s) ?? at;
        return stored === at ? -1 : stored;
      };
      sets.sort((a, b) => rank(a) - rank(b) || a.setNum - b.setNum);
      // Each stored occurrence's set numbers restart at 1, so a later one moves up past the
      // numbers the earlier ones hold, wherever the earlier ones end. A complex's rounds do the
      // same (#1661), so the card shows each block's rounds as rounds of their own.
      let base = 0;
      let roundBase = 0;
      let block = -1;
      let blockMax = 0;
      let roundMax = 0;
      for (const set of sets) {
        if (rank(set) !== block) {
          base = blockMax;
          roundBase = roundMax;
          block = rank(set);
        }
        if (block !== -1) {
          set.setNum += base;
          if (set.complexRound !== undefined) set.complexRound += roundBase;
        }
        blockMax = Math.max(blockMax, set.setNum);
        roundMax = Math.max(roundMax, set.complexRound ?? 0);
      }
    }
  }

  let lifts: WorkoutLiftResponse[];
  if (plannedLifts) {
    const emitted = new Set<string>();
    lifts = plannedLifts.map(({ lift, occurrence = 0, replaces, replacesOccurrence, added, group, groupTiming, dayGroupId, lastSet }) => {
      emitted.add(liftOccurrenceKey(lift, occurrence));
      const sets = liftMap.get(liftOccurrenceKey(lift, occurrence))?.sets ?? [];
      const complexSlot = complexSlots.find((slot) => slot.lift === lift && slot.occurrence === occurrence)?.storeAt;
      return {
        lift,
        sets,
        planned: sets.length === 0,
        ...(replaces !== undefined && { replaces }),
        ...(replacesOccurrence !== undefined && { replacesOccurrence }),
        ...(added && { added }),
        // The group the day plans the lift in (#1739); a logged-only lift below has none.
        ...(group !== undefined && { group }),
        // How the day times that group (#2064), on each of its members.
        ...(groupTiming !== undefined && { groupTiming }),
        // The program-day group that group comes from (#1743), when it isn't the row's.
        ...(dayGroupId !== undefined && { dayGroupId }),
        // The slot's last-set plan (#1740): a swapped-in lift inherits it, an added one has none.
        ...(lastSet !== undefined && { lastSet }),
        ...(complexSlot !== undefined && { complexSlot }),
        ...withOccurrence(occurrence),
      };
    });
    // Append any logged lifts not in the planned list (e.g. added ad-hoc during logging).
    for (const [key, { lift, occurrence, sets }] of liftMap.entries()) {
      if (!emitted.has(key)) {
        lifts.push({ lift, sets, planned: false, ...withOccurrence(occurrence) });
      }
    }
  } else {
    lifts = Array.from(liftMap.values()).map(({ lift, occurrence, sets }) => ({
      lift,
      sets,
      planned: false,
      ...withOccurrence(occurrence),
    }));
  }

  const firstLogged = records.reduce<Date | undefined>((min, r) => (min && min <= r.date ? min : r.date), undefined);
  const date = firstLogged
    ? toIsoDate(firstLogged)
    : scheduledDate
      ? toIsoDate(scheduledDate)
      : macrocycleStartDate !== undefined && typeof offset === 'number'
        ? toIsoDate(noScheduleWorkoutDateUTC(macrocycleStartDate, week, offset))
        : toIsoDate(new Date());
  return {
    program,
    macrocycleNum,
    workoutNum,
    week,
    ...(offset !== undefined && { offset }),
    date,
    ...(overrideDate !== undefined && { overrideDate: toIsoDate(overrideDate) }),
    skipped,
    lifts,
    ...(duplicateLifts && duplicateLifts.length > 0 && { duplicateLifts: [...duplicateLifts] }),
  };
};
