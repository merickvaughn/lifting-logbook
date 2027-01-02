import {
  buildMuscleTargetResolver,
  currentMaxLookup,
  expandComplexSlots,
  formatWeight,
  isBodyweightLift,
  movementPatternsFor,
  PROGRAM_LENGTHS,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  withMacrocycleLength,
  workoutVolumeSlots,
  type LoggedSetGroup,
  type VolumeSlot,
  type WeeklyVolume,
} from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  LiftMetadataResponse,
  MacrocycleDashboardResponse,
  TrainingMaxResponse,
  WeightUnit,
} from '@lifting-logbook/types';

import { plannedLiftName } from './liftNames';
import { programDayNumber } from './workoutLogger/groups';
import {
  BODY_WEIGHT_ONLY,
  buildWorkoutDays,
  computePlannedSets,
  liftDisplayName,
  planComplex,
  workoutDateResolver,
  type WeekRow,
  type WeekVolumeCounts,
  type WorkoutCell,
} from './workoutPlan';
import { pickUpNext, workoutStatus } from './workoutStatus';

// The macrocycle dashboard's weeks, shared by the web dashboard and the mobile Today tab (#3195).

export { computeMacrocycleProgress, type WeekRow, type WorkoutCell } from './workoutPlan';
export { isTimeable } from './workoutStatus';

/** A workout's status on a dashboard card. */
export const WORKOUT_STATUS_LABELS: Record<WorkoutCell['status'], string> = {
  completed: 'Completed',
  upcoming: 'Upcoming',
  missed: 'Missed',
  skipped: 'Skipped',
};

/**
 * A planned set's weight on a Day card (#2935). A bodyweight lift's is its total, body weight
 * included, which the card can't split, having no day's weigh-in: "total" says so, as the
 * logger's "lbs total" does, so it doesn't read as weight to add. One with no load is body weight.
 */
export function plannedSetWeight(weight: number, bodyweight: boolean, unit: WeightUnit): string {
  if (!bodyweight) return formatWeight(weight, 'lbs', unit);
  return weight === 0 ? BODY_WEIGHT_ONLY : `${formatWeight(weight, 'lbs', unit)} total`;
}

/** What {@link buildDashboardWeeks} reads. */
export interface DashboardWeeksInput {
  dashboard: MacrocycleDashboardResponse;
  /** The program's spec as stored; the macrocycle's own length is applied here (#2675). */
  programSpecs: readonly LiftingProgramSpecResponse[];
  maxes: readonly TrainingMaxResponse[];
  /** The lifter's complexes and the built-in ones; empty when none are planned or they didn't load. */
  complexes: readonly BarbellComplexResponse[];
  /** The lifter's custom lifts, deleted ones too, to name and weigh their rows (#1293, #2935). */
  customLifts: readonly CustomLiftResponse[];
  unit: WeightUnit;
  /** The lifter's calendar day (YYYY-MM-DD), which divides missed from upcoming. */
  today: string;
}

/** One week of the dashboard: its cards, and the working sets it plans and has done (#1019). */
export interface DashboardWeek {
  week: number;
  workouts: WorkoutCell[];
  /** Planned sets of its workouts that aren't skipped, a complex counted as its lifts. */
  planned: VolumeSlot[];
  done: VolumeSlot[];
}

export interface DashboardWeeks {
  weeks: DashboardWeek[];
  /**
   * Sets logged in a workout the grid doesn't list, such as one past the program's last day from a
   * schedule saved before #1023: noted under the grid, not dropped (#1019).
   */
  unlistedLogged: { workoutNum: number; sets: number }[];
  /** The last workout's date as the grid dates it, which Change length starts from (#2726). */
  lastDate: string | null;
  /** Names a stored lift as the cards name it (#1963), for the page's volume counts. */
  liftName: (lift: string) => string;
}

/**
 * The dashboard's weeks, every workout of the macrocycle dated and judged from the dashboard read
 * alone, with no per-workout read (#740). A workout's date is the day it was logged, else its
 * override, else its scheduled date (#1023). A workout with any set logged is completed; the
 * dashboard carries no ended mark (#2850). Each card lists the day as its lift overrides leave it
 * (#1019): a swap takes its slot's row, priced from the replacement's own max; an added lift has no
 * row, so no planned sets; a row naming a complex plans from its weakest lift (#1495). An older API
 * may leave out the lists and maps, which then count nothing as done, skipped or overridden.
 */
export function buildDashboardWeeks(input: DashboardWeeksInput): DashboardWeeks {
  const { dashboard, maxes, complexes, customLifts, unit, today } = input;
  const specs = withMacrocycleLength(input.programSpecs, dashboard.lengthWeeks);
  const workoutDays = buildWorkoutDays(specs, dashboard.macrocycleStartDate, dashboard.program);
  const dateOf = workoutDateResolver(dashboard);
  const skipped = new Set(dashboard.skippedWorkoutNums ?? []);
  const completed = new Set(dashboard.completedWorkoutNums ?? []);
  const liftOverrides = dashboard.liftOverrides ?? {};
  const loggedByWorkout = new Map<number, LoggedSetGroup[]>();
  for (const { workoutNum, ...group } of dashboard.loggedSetCounts ?? []) {
    const groups = loggedByWorkout.get(workoutNum);
    if (groups) groups.push(group);
    else loggedByWorkout.set(workoutNum, [group]);
  }

  const maxFor = currentMaxLookup(maxes);
  const weightFor = (lift: string) => maxFor(lift)?.weight;
  const componentsOf = (id: string) => complexes.find((c) => c.id === id)?.components.map((c) => c.lift);
  // Import and a swap can store a lift by its id; named as the workout pages name it (#1963).
  const liftName = plannedLiftName(specs, customLifts);
  const countable = (slots: VolumeSlot[]) => slots.map((s) => ({ ...s, lift: liftDisplayName(s.lift, complexes) }));

  const weekNums = [...new Set(workoutDays.map((w) => w.week))];
  const weeks = weekNums.map((week): DashboardWeek => {
    const planned: VolumeSlot[] = [];
    const done: VolumeSlot[] = [];
    const workouts = workoutDays
      .filter((w) => w.week === week)
      .map((w): WorkoutCell => {
        const isSkipped = skipped.has(w.workoutNum);
        const date = dateOf(w);
        const slots = workoutVolumeSlots(
          week,
          w.lifts,
          liftOverrides[w.workoutNum] ?? [],
          loggedByWorkout.get(w.workoutNum) ?? [],
        );
        // A planned complex round is a set of each of its lifts (#1818, #2082); sets logged in a
        // complex are already stored per lift. A complex that didn't load is counted under its name.
        if (!isSkipped) planned.push(...countable(expandComplexSlots(slots.planned, componentsOf)));
        done.push(...countable(slots.done));
        // Which day of the program the workout is, as the logger's header names it (#1848).
        const dayNumber = programDayNumber(specs, w.offset);
        return {
          workoutNum: w.workoutNum,
          ...(dayNumber !== undefined && { dayNumber }),
          date,
          status: workoutStatus(date, completed.has(w.workoutNum), isSkipped, today),
          lifts: slots.lifts.map(({ lift, row }) => {
            if (!row) return { name: liftName(liftDisplayName(lift, complexes)), sets: [] };
            const spec = { ...row, lift };
            const complex = planComplex(lift, spec, weightFor, complexes, unit);
            if (complex) return { name: complex.complex.name, sets: complex.plannedSets };
            return {
              name: liftName(lift),
              ...(isBodyweightLift(lift, customLifts) && { bodyweight: true }),
              ...(weightFor(lift) === undefined && { noMax: true }),
              sets: computePlannedSets(spec, weightFor(lift) ?? 0, undefined, unit),
            };
          }),
        };
      });
    return { week, workouts, planned, done };
  });

  const listed = new Set(workoutDays.map((w) => w.workoutNum));
  const unlistedLogged = [...loggedByWorkout]
    .filter(([workoutNum]) => !listed.has(workoutNum))
    .sort(([a], [b]) => a - b)
    .map(([workoutNum, groups]) => ({ workoutNum, sets: groups.reduce((sum, g) => sum + g.sets, 0) }));
  const lastDate = workoutDays.reduce<string | null>((latest, w) => {
    const date = dateOf(w);
    return latest === null || date > latest ? date : latest;
  }, null);
  return { weeks, unlistedLogged, lastDate, liftName };
}

/**
 * The dashboard's weeks with each one's working sets, Planned and Done, per muscle group and per
 * movement pattern (#1019), counted with the lifter's muscle settings and custom lifts. A lift the
 * counts can't place is named as the cards name it (#1963). Shared by the web dashboard and the
 * mobile Today tab (#3198).
 */
export function weeksWithVolume(
  built: Pick<DashboardWeeks, 'weeks' | 'liftName'>,
  overrides: readonly LiftMetadataResponse[],
  customLifts: readonly CustomLiftResponse[],
): WeekRow[] {
  const targetsFor = buildMuscleTargetResolver(overrides, customLifts);
  const patternsFor = (lift: string) => movementPatternsFor(lift, customLifts);
  const countsOf = (week: number, slots: VolumeSlot[]): WeekVolumeCounts => {
    const named = ({ counts, uncounted }: WeeklyVolume = { week, counts: [], uncounted: [] }): WeeklyVolume => ({
      week,
      counts,
      uncounted: uncounted.map((u) => ({ ...u, lift: built.liftName(u.lift) })),
    });
    return {
      muscles: named(weeklySetsByMuscleGroup(slots, targetsFor)[0]),
      patterns: named(weeklySetsByPattern(slots, patternsFor)[0]),
    };
  };
  return built.weeks.map(({ week, workouts, planned, done }) => ({
    week,
    workouts,
    volume: { planned: countsOf(week, planned), done: countsOf(week, done) },
  }));
}

/** Whether a week has any set to count, planned or done, or a lift it couldn't count. */
export function hasWeekVolume(volume: NonNullable<WeekRow['volume']>): boolean {
  return [volume.planned.muscles, volume.done.muscles].some((v) => v.counts.length > 0 || v.uncounted.length > 0);
}

/**
 * How many weeks a dashboard block holds: a 'mesocycle'-style program's block (5/3/1's three
 * weeks), else 1, so a 'repeating' program (Leangains, RPT, custom) stays flat. Both numbers come
 * from core's `PROGRAM_LENGTHS`, which the plan page's `resolveProgramPlanMeta` reads too, so the
 * two pages group a program's weeks alike without a second copy of the rule.
 */
export function dashboardMesocycleWeeks(program: string): number {
  const registered = PROGRAM_LENGTHS[program];
  return registered?.phaseStyle === 'mesocycle' ? registered.mesocycleWeeks : 1;
}

/**
 * Groups week rows into mesocycles ("blocks") of `mesocycleWeeks` weeks — 5/3/1's
 * four 3-week blocks. Returns null when there is nothing to group: one-week blocks
 * (Leangains, RPT) or a program that is a single block, where a lone "Mesocycle 1"
 * header would only add noise.
 */
export function groupWeeksIntoBlocks<W extends { week: number }>(
  weeks: readonly W[],
  mesocycleWeeks: number,
): { block: number; firstWeek: number; lastWeek: number; rows: W[] }[] | null {
  if (mesocycleWeeks <= 1) return null;
  const blocks = new Map<number, { firstWeek: number; lastWeek: number; rows: W[] }>();
  for (const row of weeks) {
    const block = Math.ceil(row.week / mesocycleWeeks);
    const group = blocks.get(block);
    if (group) {
      group.rows.push(row);
      group.lastWeek = row.week;
    } else {
      blocks.set(block, { firstWeek: row.week, lastWeek: row.week, rows: [row] });
    }
  }
  if (blocks.size <= 1) return null;
  return [...blocks.entries()].map(([block, group]) => ({ block, ...group }));
}

/**
 * The weeks with a workout under way (sets logged, not ended) still to do: the dashboard counts a
 * workout with any set logged as completed, but a client that carries on with that workout (the
 * mobile Today tab, #3195) shows it In progress. Its progress count, current week and open week
 * then treat it as upcoming, so its week is the one that opens. The web dashboard doesn't use this.
 */
export function withUnderWay<W extends Pick<WeekRow, 'workouts'>>(weeks: readonly W[], workoutNum: number | undefined): W[] {
  if (workoutNum === undefined) return [...weeks];
  return weeks.map((w) => ({
    ...w,
    workouts: w.workouts.map((c) => (c.workoutNum === workoutNum ? { ...c, status: 'upcoming' as const } : c)),
  }));
}

/** The first week with a workout still to do, or undefined when none is left. */
export function findCurrentWeek(weeks: readonly Pick<WeekRow, 'week' | 'workouts'>[]): number | undefined {
  return weeks.find((row) => row.workouts.some((w) => w.status === 'upcoming'))?.week;
}

/**
 * The week the dashboard opens: the current week; with nothing upcoming, the first week holding a
 * missed workout, since it can still be logged (#2926); with neither, the last week.
 */
export function findOpenWeek(weeks: readonly Pick<WeekRow, 'week' | 'workouts'>[]): number | undefined {
  return (
    findCurrentWeek(weeks) ??
    weeks.find((row) => row.workouts.some((w) => w.status === 'missed'))?.week ??
    weeks[weeks.length - 1]?.week
  );
}

/**
 * The workout the Up next card offers (#3057): the first upcoming one, or with none upcoming the
 * first missed one, which can still be logged (the rule that picks the open week, #2926).
 */
export function findUpNext(weeks: readonly Pick<WeekRow, 'workouts'>[]): WorkoutCell | undefined {
  return pickUpNext(weeks.flatMap((row) => row.workouts));
}
