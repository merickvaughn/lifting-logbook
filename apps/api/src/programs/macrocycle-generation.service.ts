import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { MacrocycleStatus, RedateMacrocycleResponse, UserWorkoutSchedule } from '@lifting-logbook/types';
import {
  MacrocycleDashboard,
  LiftingProgramSpec,
  distributeWorkouts,
  formatDateYYYYMMDD,
  liftIdFor,
  MaxReductionFlag,
  programWorkoutKeys,
  SkippedLift,
  TrainingMax,
  TrainingMaxHistoryEntry,
  updateMacrocycle,
  toUTCMidnight,
  updateMaxes,
  weekTypeForDate,
  toIsoDate,
  withMacrocycleLength,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { ScheduledWorkout } from '../ports/IMacrocycleScheduledWorkoutRepository';
import { ProgramNotFoundError, InvalidRequestError, RequestConflictError } from '../ports/errors';
import { StartNewMacrocycleDto } from './start-new-macrocycle.dto';
import {
  assertMacrocycleWritable,
  checkMacrocycleId,
  dashboardOrNull,
  lockForMacrocycleWrite,
  lockForRenumbering,
  closingEnd,
  weekdayOf,
  ensureCurrentRow,
  forgetBatchKeys,
  nextMacrocycleNumber,
  notCurrent,
} from './macrocycle-history.util';
import { renumberProgram } from './macrocycle-renumbering';
import { assertMacrocycleLength, macrocycleProgramSpec } from './macrocycle-spec.util';
import { progressionSettingsFor } from './effective-slot-map.util';
import { isCustomProgramId } from './program.pipe';
import { modificationModesFor, ownMaxesFor, saveOwnMaxes } from '../lifts/lift-modification.util';

type MacrocycleRepos = Pick<
  RepositoryBundle,
  | 'macrocycle'
  | 'macrocycleDashboard'
  | 'macrocycleScheduledWorkout'
  | 'liftingProgramSpec'
  | 'liftRecord'
  | 'trainingMax'
  | 'trainingMaxHistory'
  | 'userSettings'
  | 'workoutLiftOverride'
  | 'workoutDateOverride'
  | 'importBatch'
  | 'liftModification'
  | 'liftMetadata'
  | 'customLift'
>;

/**
 * Static metadata required to bootstrap macrocycle 1 for each supported program.
 * ADD AN ENTRY HERE when a new program is made available in onboarding —
 * omitting it causes 400 Bad Request for every first-time user of that program.
 *
 * ALSO add a spec entry to PRESET_BASE_SPECS in packages/core/src/presets/index.ts.
 * Without a spec, getProgramSpec() returns [] for that program. Users with a
 * workout schedule will have saveScheduledDates silently skipped (degraded but
 * safe), and the macrocycle view will render with no program spec data.
 * ALSO add a canonical length to PROGRAM_LENGTHS (packages/core/src/presets/
 * programLengths.ts), or the program's schedule and plan collapse to its 1-block
 * length instead of the advertised duration (issue #680).
 * These three registries must stay in sync. The PRESET_BASE_SPECS ⊆ PROGRAM_DEFAULTS
 * direction is enforced by program-defaults.registry-sync.spec.ts (issue #747); the
 * reciprocal PRESET_BASE_SPECS ⊆ PROGRAM_LENGTHS guard lives in core's
 * programLengths.test.ts.
 *
 * Exported for that guard test.
 */
export const PROGRAM_DEFAULTS: Record<string, { macrocycleUnit: string; programType: string }> = {
  '5-3-1': { macrocycleUnit: 'week', programType: '5-3-1' },
  'rpt': { macrocycleUnit: 'week', programType: 'rpt' },
  'starting-strength': { macrocycleUnit: 'week', programType: 'starting-strength' },
  'stronglifts': { macrocycleUnit: 'week', programType: 'stronglifts' },
  'ppl': { macrocycleUnit: 'week', programType: 'ppl' },
  'upper-lower': { macrocycleUnit: 'week', programType: 'upper-lower' },
  '531': { macrocycleUnit: 'week', programType: '531' },
  '531-bbb': { macrocycleUnit: 'week', programType: '531-bbb' },
  'javorek-complexes': { macrocycleUnit: 'week', programType: 'javorek-complexes' },
  '531-forever': { macrocycleUnit: 'week', programType: '531-forever' },
  'leangains': { macrocycleUnit: 'week', programType: 'leangains' },
  'conjugate': { macrocycleUnit: 'week', programType: 'conjugate' },
  'smolov': { macrocycleUnit: 'week', programType: 'smolov' },
  'juggernaut': { macrocycleUnit: 'week', programType: 'juggernaut' },
  'creeping-death-2': { macrocycleUnit: 'week', programType: 'creeping-death-2' },
  'gvt-10x10': { macrocycleUnit: 'week', programType: 'gvt-10x10' },
};

/**
 * Replaces a new macrocycle's scheduled rows: one per program day, dated by the user's
 * schedule in the program's own order (issue #1023, ADR-037).
 *
 * Workout N is the program's N-th `(week, offset)` day ({@link programWorkoutKeys},
 * the numbering the Macrocycle Dashboard and the workout endpoint read) and gets the
 * schedule's N-th date. So the schedule sets only the pace: a schedule training more
 * or fewer days a week than the program, or a different number each week, stretches
 * or compresses the calendar instead of re-numbering the program. Each row's
 * `weekNum` is its day's program week. The program is tiled to its canonical length
 * first: repeating programs (Leangains, RPT) store a 1-week block but run 8–12 weeks
 * (issue #680).
 *
 * With no schedule, or nothing to date, the rows are cleared rather than left alone.
 * `deleteCurrentMacrocycle` clears only the current macrocycle's rows, so a macrocycle number
 * reused after a delete, or via `fromMacrocycleNum`, would otherwise inherit dates a
 * previous macrocycle of that number was given.
 */
async function saveScheduledDates(
  repos: Pick<MacrocycleRepos, 'macrocycleScheduledWorkout'>,
  program: string,
  macrocycleNum: number,
  macrocycleDate: Date,
  programSpec: LiftingProgramSpec[],
  workoutSchedule: UserWorkoutSchedule | null,
  logger: Logger,
): Promise<ScheduledWorkout[]> {
  const workouts = workoutSchedule
    ? datesForProgramDays(program, macrocycleNum, macrocycleDate, programSpec, workoutSchedule, logger)
    : [];
  await repos.macrocycleScheduledWorkout.saveScheduledWorkouts(program, macrocycleNum, workouts);
  return workouts;
}

function datesForProgramDays(
  program: string,
  macrocycleNum: number,
  macrocycleDate: Date,
  programSpec: LiftingProgramSpec[],
  workoutSchedule: UserWorkoutSchedule,
  logger: Logger,
): ScheduledWorkout[] {
  const days = programWorkoutKeys(program, programSpec);
  if (days.length === 0) return [];
  const dates = distributeWorkouts(days.length, workoutSchedule, macrocycleDate).flatMap(
    (week) => week.workouts,
  );
  // A valid schedule has at least one day, and distributeWorkouts then dates every
  // workout. Any other count, none included, breaks its contract. Numbering doesn't
  // depend on the schedule (ADR-037), so no rows costs only the dates: the macrocycle
  // runs unscheduled instead of failing to start for every scheduled user.
  if (dates.length !== days.length) {
    logger.error(
      { program, macrocycleNum, programDays: days.length, dated: dates.length, schedule: workoutSchedule },
      'distributeWorkouts dated the wrong number of workouts; the macrocycle is left unscheduled (#1023)',
    );
    return [];
  }
  return days.flatMap((day, i) => {
    const scheduledDate = dates[i];
    return scheduledDate ? [{ workoutNum: i + 1, weekNum: day.week, scheduledDate }] : [];
  });
}

/**
 * The scheduled rows re-dating the current macrocycle leaves it (issue #1032, ADR-037 amendment).
 *
 * - **Logged and skipped workouts keep their rows**, whatever order they were done in.
 * - **Rescheduled workouts** (a `workout_date_override`) keep their override, which decides their
 *   date, and their row. They take no schedule day.
 * - **With a schedule**, every other program day gets a new row. The lowest-numbered one takes the
 *   schedule's first day on or after `from` (or the macrocycle's start, if later), and the rest
 *   follow in program order. The schedule's weeks count from the macrocycle's first week, so a
 *   rotating schedule stays in step with it.
 * - **Without one**, those days get no row, and the rescheduled ones lose theirs, so a macrocycle
 *   with nothing logged or skipped leaves schedule mode.
 *
 * Rows past the program's last day (scheduled before #1023) go, unless logged or skipped. Returns
 * null, after logging an error, when `distributeWorkouts` dates too few days.
 */
export function redatedScheduledWorkouts(
  program: string,
  programSpec: LiftingProgramSpec[],
  input: {
    rows: readonly ScheduledWorkout[];
    done: ReadonlySet<number>;
    rescheduled: ReadonlySet<number>;
    workoutSchedule: UserWorkoutSchedule | null;
    macrocycleDate: Date;
    from: Date;
  },
  logger: Logger,
): { rows: ScheduledWorkout[]; redated: ScheduledWorkout[] } | null {
  const { done, rescheduled, workoutSchedule, macrocycleDate } = input;
  const days = programWorkoutKeys(program, programSpec);
  const keep = (n: number) => done.has(n) || (workoutSchedule !== null && rescheduled.has(n));
  const kept = input.rows.filter((row) => keep(row.workoutNum));
  const toDate = workoutSchedule
    ? days.flatMap((day, i) => (done.has(i + 1) || rescheduled.has(i + 1) ? [] : [{ workoutNum: i + 1, weekNum: day.week }]))
    : [];
  if (!workoutSchedule || toDate.length === 0) return { rows: kept, redated: [] };

  const dates = scheduleDatesFrom(workoutSchedule, macrocycleDate, input.from, toDate.length);
  if (dates.length !== toDate.length) {
    logger.error(
      { program, toDate: toDate.length, dated: dates.length, schedule: workoutSchedule },
      'distributeWorkouts dated too few workouts; the macrocycle is not re-dated (#1032)',
    );
    return null;
  }
  const redated = toDate.flatMap((w, i) => {
    const scheduledDate = dates[i];
    return scheduledDate ? [{ ...w, scheduledDate }] : [];
  });
  return {
    rows: [...kept, ...redated].sort((a, b) => a.workoutNum - b.workoutNum),
    redated,
  };
}

/**
 * The schedule's first `count` days on or after `fromDate` (or the macrocycle's start, if later),
 * with the schedule's weeks counted from the macrocycle's first week, so a rotating schedule stays
 * in step with it (#1032). Fewer when `distributeWorkouts` dates fewer, which the caller checks.
 *
 * Dated from the Monday of `from`'s week, with a rotating schedule turned to the week it is on
 * there, then trimmed to `from`: that week holds at most six dates before it. So the work is
 * bounded by `count`, however far `from` is from the macrocycle's start.
 */
export function scheduleDatesFrom(
  workoutSchedule: UserWorkoutSchedule,
  macrocycleDate: Date,
  fromDate: Date,
  count: number,
): Date[] {
  if (count === 0) return [];
  const start = toUTCMidnight(macrocycleDate);
  const from = toUTCMidnight(fromDate) > start ? toUTCMidnight(fromDate) : start;
  const weeksIn = Math.round((mondayOf(from).getTime() - mondayOf(start).getTime()) / (7 * 86_400_000));
  return distributeWorkouts(count + 7, rotatedBy(workoutSchedule, weeksIn), from)
    .flatMap((week) => week.workouts)
    .filter((date) => date >= from)
    .slice(0, count);
}

/** UTC midnight of the Monday of `date`'s week, as `distributeWorkouts` aligns weeks. */
function mondayOf(date: Date): Date {
  const d = toUTCMidnight(date);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

/** The schedule as it runs `weeks` weeks in: a rotating one starts on that week's pattern. */
function rotatedBy(schedule: UserWorkoutSchedule, weeks: number): UserWorkoutSchedule {
  const pattern = schedule.weeks ?? [];
  if (schedule.type !== 'rotating' || pattern.length === 0) return schedule;
  const k = weeks % pattern.length;
  return { ...schedule, weeks: [...pattern.slice(k), ...pattern.slice(0, k)] };
}

/** Weights equal to the cent are the same max; the history and the preview compare this way. */
export function round2dp(w: number): number {
  return Math.round(w * 100) / 100;
}

/** Exported for direct unit testing of the change-detection comparison precision. */
export function buildHistoryEntries(
  prevMaxes: TrainingMax[],
  newMaxes: TrainingMax[],
  date: Date,
  source: 'test' | 'program',
): Omit<TrainingMaxHistoryEntry, 'id'>[] {
  const prevMap = new Map(prevMaxes.map((m) => [m.lift, round2dp(m.weight)]));
  return newMaxes
    .filter((m) => prevMap.get(m.lift) !== round2dp(m.weight))
    .map((m) => ({
      lift: m.lift,
      weight: m.weight,
      reps: 1,
      date,
      isPR: false,
      source,
      goalMet: false,
    }));
}

/** A training max the lifter chose when starting a macrocycle (#2316). */
export interface ChosenMax {
  lift: string;
  weight: number;
}

type CustomLifts = Awaited<ReturnType<MacrocycleRepos['customLift']['list']>>;

/**
 * `maxes` with each chosen weight in place of its lift's, matched by lift id, and any chosen lift
 * with no max added. Every row is kept: a lift stored under two spellings has the choice on each.
 * A changed max is dated `date`, the new macrocycle's start, so the sets logged in it can still
 * move it (a max ignores sets older than it). Two choices for one lift: the last wins.
 */
export function withChosenMaxes(maxes: TrainingMax[], chosen: readonly ChosenMax[], date: Date): TrainingMax[] {
  if (chosen.length === 0) return maxes;
  const choices = new Map(chosen.map((c) => [liftIdFor(c.lift), c]));
  const result = maxes.map((m) => {
    const choice = choices.get(liftIdFor(m.lift));
    if (!choice || round2dp(choice.weight) === round2dp(m.weight)) return m;
    // A stored max keeps its spelling, which its sets and the settings page match on.
    return { lift: m.lift, weight: choice.weight, dateUpdated: date };
  });
  const stored = new Set(maxes.map((m) => liftIdFor(m.lift)));
  for (const [id, { lift, weight }] of choices) {
    if (!stored.has(id)) result.push({ lift, weight, dateUpdated: date });
  }
  return result;
}

export interface MacrocycleGenerationResult {
  dashboard: MacrocycleDashboard;
  programSpec: LiftingProgramSpec[];
  /** The rows just saved for the new macrocycle, so its current week type needs no re-read. */
  scheduledWorkouts: ScheduledWorkout[];
  /** The status the macrocycle before it closed with; absent when the start ended none. */
  endedStatus?: MacrocycleStatus;
}

@Injectable()
export class MacrocycleGenerationService {
  private readonly logger = new Logger(MacrocycleGenerationService.name);

  async startNewMacrocycle(
    repos: MacrocycleRepos,
    program: string,
    dto: StartNewMacrocycleDto & { lengthWeeks?: number } = {},
    macrocycleId?: string,
    chosen: readonly ChosenMax[] = [],
  ): Promise<MacrocycleGenerationResult> {
    // Every start takes the macrocycle lock before reading anything, so an import can't
    // renumber between the reads and the writes (decision 13). A stale page's source id is a
    // 409, and an id the program doesn't list is a 404 (decision 3). Imported history can't feed
    // the training maxes (decision 2).
    let sourceRow: MacrocycleRow | null = null;
    if (dto.fromMacrocycleNum !== undefined) {
      sourceRow = await checkMacrocycleId(repos, program, dto.fromMacrocycleNum, macrocycleId, 'POST macrocycles');
    } else {
      await lockForMacrocycleWrite(repos);
    }
    // Before anything is written: a length the program can't run is a 400 (#2675).
    await assertMacrocycleLength(repos, program, dto.lengthWeeks);
    const dashboard = await repos.macrocycleDashboard.getMacrocycleDashboard(program);
    // A second tab or a repeated request can't end a second macrocycle (#1862). The lock is
    // shared, so this doesn't cover two starts that arrive at the same instant.
    if (dto.expectedMacrocycleNum !== undefined && dto.expectedMacrocycleNum !== dashboard.macrocycleNum) {
      throw notCurrent(program, dashboard.macrocycleNum);
    }
    const sourceMacrocycleNum = dto.fromMacrocycleNum ?? dashboard.macrocycleNum;
    const closingRow = await ensureCurrentRow(repos, dashboard);
    if (sourceRow) assertMacrocycleWritable(program, sourceRow);
    // One past every stored number, not the source + 1, so `fromMacrocycleNum` can't reuse a
    // number and a new macrocycle can't land on imported history (ADR-042).
    const newMacrocycleNum = await nextMacrocycleNumber(repos, program, dashboard);

    const [baseSpec, trainingMaxes, liftRecords, liftOverrides, settings, customLifts] = await Promise.all([
      repos.liftingProgramSpec.getProgramSpec(program),
      repos.trainingMax.getTrainingMaxes(program),
      repos.liftRecord.getLiftRecords(program, sourceMacrocycleNum),
      repos.workoutLiftOverride.getOverridesForMacrocycle(program, sourceMacrocycleNum),
      repos.userSettings.getSettings(),
      repos.customLift.list(),
    ]);

    let prevDashboard = dashboard;
    if (dto.fromMacrocycleNum !== undefined) {
      if (liftRecords.length === 0) {
        throw new InvalidRequestError(
          `No lift records found for macrocycle ${dto.fromMacrocycleNum}`,
        );
      }
      const minDate = liftRecords.reduce(
        (min, r) => (r.date < min ? r.date : min),
        liftRecords[0]!.date,
      );
      prevDashboard = { ...dashboard, macrocycleNum: dto.fromMacrocycleNum, macrocycleDate: minDate };
    }

    const newMacrocycle = updateMacrocycle(prevDashboard, {
      macrocycleNum: newMacrocycleNum,
      ...(dto.macrocycleDate && { overrideDate: new Date(dto.macrocycleDate) }),
    });
    // Deliberate: flagged reductions are silently blocked here — they are not surfaced
    // to the caller when advancing a macrocycle. Use recalculateMaxes to review flagged reductions.
    // Each macrocycle runs its own length (#2675): the closing one and the source of its maxes
    // theirs, the new one the length chosen for it.
    const closingSpec = withMacrocycleLength(baseSpec, closingRow.lengthWeeks);
    const sourceSpec = sourceRow ? withMacrocycleLength(baseSpec, sourceRow.lengthWeeks) : closingSpec;
    const programSpec = withMacrocycleLength(baseSpec, dto.lengthWeeks);
    const ended = await this.endOfMacrocycleMaxes(repos, program, sourceSpec, trainingMaxes, liftRecords, liftOverrides, settings, customLifts);
    this.warnSkipped(program, sourceMacrocycleNum, ended.skipped);

    // The new row goes first: a concurrent request that took this number makes it throw a 409
    // before anything else is written (the request transaction rolls back the rest anyway).
    await repos.macrocycle.create({
      program,
      macrocycleNum: newMacrocycle.macrocycleNum,
      startDate: toUTCMidnight(newMacrocycle.macrocycleDate),
      status: 'in-progress',
      origin: 'live',
      ...(dto.lengthWeeks !== undefined ? { lengthWeeks: dto.lengthWeeks } : {}),
    });
    // Every write here shares the request's transaction, so a failure at any step leaves none of
    // them; the order only puts the dashboard, which other reads key on, last.
    const endedStatus = await this.closeMacrocycle(repos, {
      dashboard,
      closingRow,
      programSpec: closingSpec,
      trainingMaxes,
      ended,
      date: newMacrocycle.macrocycleDate,
      chosen,
    });
    const scheduledWorkouts = await saveScheduledDates(repos, program, newMacrocycle.macrocycleNum, newMacrocycle.macrocycleDate, programSpec, settings.workoutSchedule, this.logger);
    await repos.macrocycleDashboard.saveMacrocycleDashboard(newMacrocycle);

    // A start dated before stored history sorts among it, so the program renumbers (#1199).
    const changes = await renumberProgram(repos, program);
    const macrocycleNum = changes.get(newMacrocycle.macrocycleNum) ?? newMacrocycle.macrocycleNum;
    return { dashboard: { ...newMacrocycle, macrocycleNum }, programSpec, scheduledWorkouts, endedStatus };
  }

  /**
   * The training maxes ending the program's current macrocycle would store, computed exactly as
   * {@link startNewMacrocycle} computes them, with nothing written (#2316). The caller has read
   * the current macrocycle, the program's stored maxes and the custom lifts, so they aren't read
   * again.
   */
  async previewEndOfMacrocycleMaxes(
    repos: MacrocycleRepos,
    dashboard: MacrocycleDashboard,
    trainingMaxes: TrainingMax[],
    customLifts: CustomLifts,
  ): Promise<TrainingMax[]> {
    const { program, macrocycleNum } = dashboard;
    const [programSpec, liftRecords, liftOverrides, settings] = await Promise.all([
      macrocycleProgramSpec(repos, program, macrocycleNum),
      repos.liftRecord.getLiftRecords(program, macrocycleNum),
      repos.workoutLiftOverride.getOverridesForMacrocycle(program, macrocycleNum),
      repos.userSettings.getSettings(),
    ]);
    const { maxes } = await this.endOfMacrocycleMaxes(
      repos,
      program,
      programSpec,
      trainingMaxes,
      liftRecords,
      liftOverrides,
      settings,
      customLifts,
    );
    return maxes;
  }

  /**
   * Ends the program's current macrocycle without starting its next one, for a lifter moving to
   * another program (#2316). It ends as {@link startNewMacrocycle} ends one: the maxes are
   * recalculated from its sets, with history dated `macrocycleDate` (the next macrocycle's start),
   * and its row is closed. The program is then left with no current macrocycle. It takes the
   * macrocycle lock; the caller has checked the macrocycle is the one the lifter meant to end.
   * Returns the status it closed with.
   */
  async endMacrocycle(repos: MacrocycleRepos, program: string, macrocycleDate: Date): Promise<MacrocycleStatus> {
    await lockForMacrocycleWrite(repos);
    const dashboard = await repos.macrocycleDashboard.getMacrocycleDashboard(program);
    const closingRow = await ensureCurrentRow(repos, dashboard);
    const num = dashboard.macrocycleNum;
    // The lock is shared, so two requests can both read this macrocycle as current. Removing the
    // dashboard first makes the second wait for the first, then find nothing to remove and stop
    // before writing anything.
    if (!(await repos.macrocycleDashboard.deleteMacrocycleDashboard(program))) {
      throw new RequestConflictError(
        `Macrocycle ${num} of '${program}' was just ended by another request. Reload the page to see it.`,
        { code: 'macrocycle-not-current', fields: { macrocycleNum: null } },
      );
    }
    const [baseSpec, trainingMaxes, liftRecords, liftOverrides, settings, customLifts] = await Promise.all([
      repos.liftingProgramSpec.getProgramSpec(program),
      repos.trainingMax.getTrainingMaxes(program),
      repos.liftRecord.getLiftRecords(program, num),
      repos.workoutLiftOverride.getOverridesForMacrocycle(program, num),
      repos.userSettings.getSettings(),
      repos.customLift.list(),
    ]);
    const programSpec = withMacrocycleLength(baseSpec, closingRow.lengthWeeks);
    const ended = await this.endOfMacrocycleMaxes(repos, program, programSpec, trainingMaxes, liftRecords, liftOverrides, settings, customLifts);
    this.warnSkipped(program, num, ended.skipped);
    return this.closeMacrocycle(repos, { dashboard, closingRow, programSpec, trainingMaxes, ended, date: macrocycleDate });
  }

  /**
   * Closes the current macrocycle and stores what its end recalculated, for both the start of the
   * next one and an end with none (#2316). The row ends on its last session, or its start with
   * none (decision 1), and a status the lifter chose stays. The lifter's `chosen` maxes replace
   * the recalculated ones before anything is stored, so each change is one history entry, dated
   * `date`. Returns the status the row closed with.
   */
  private async closeMacrocycle(
    repos: MacrocycleRepos,
    closing: {
      dashboard: MacrocycleDashboard;
      closingRow: Awaited<ReturnType<typeof ensureCurrentRow>>;
      programSpec: LiftingProgramSpec[];
      trainingMaxes: TrainingMax[];
      ended: Awaited<ReturnType<MacrocycleGenerationService['endOfMacrocycleMaxes']>>;
      date: Date;
      chosen?: readonly ChosenMax[];
    },
  ): Promise<MacrocycleStatus> {
    const { dashboard, closingRow, programSpec, trainingMaxes, ended, date } = closing;
    const { program, macrocycleNum: num } = dashboard;
    const [scheduled, dateOverrides, workoutNums, ranges] = await Promise.all([
      repos.macrocycleScheduledWorkout.getScheduledWorkouts(program, num),
      repos.workoutDateOverride.getOverridesForMacrocycle(program, num),
      repos.liftRecord.getLoggedWorkoutNums(program, num),
      repos.liftRecord.getMacrocycleDateRanges(program, num),
    ]);
    const end = closingEnd(closingRow, ranges.get(num)?.last, workoutNums, programWorkoutKeys(program, programSpec).length);
    await repos.macrocycle.close(program, num, end);
    const maxes = withChosenMaxes(ended.maxes, closing.chosen ?? [], date);
    await repos.trainingMax.saveTrainingMaxes(program, maxes);
    // The source is the week type of the macrocycle being closed, not the one being opened.
    const source =
      weekTypeForDate(program, dashboard.macrocycleDate, programSpec, { scheduled, overrides: dateOverrides }) === 'test'
        ? 'test'
        : 'program';
    const historyEntries = buildHistoryEntries(trainingMaxes, maxes, date, source);
    if (historyEntries.length > 0) {
      await repos.trainingMaxHistory.appendHistoryEntries(program, historyEntries);
    }
    await saveOwnMaxes(repos, program, ended.modificationLifts, ended.modificationMaxes, ended.newModificationMaxes, date, source);
    return end.status;
  }

  /**
   * The end-of-macrocycle recalculation, shared by the start, the end and the preview so they
   * can't disagree (#2316). The macrocycle ends here, so an off-program percent_wave lift moves
   * once (#1211).
   */
  private async endOfMacrocycleMaxes(
    repos: MacrocycleRepos,
    program: string,
    programSpec: LiftingProgramSpec[],
    trainingMaxes: TrainingMax[],
    liftRecords: Awaited<ReturnType<MacrocycleRepos['liftRecord']['getLiftRecords']>>,
    liftOverrides: Awaited<ReturnType<MacrocycleRepos['workoutLiftOverride']['getOverridesForMacrocycle']>>,
    settings: Awaited<ReturnType<MacrocycleRepos['userSettings']['getSettings']>>,
    customLifts: CustomLifts,
  ) {
    const { modes: modificationModes, lifts: modificationLifts } = await modificationModesFor(repos, liftRecords);
    const modificationMaxes = await ownMaxesFor(repos, program, liftRecords, modificationModes);
    const { maxes, skipped, modificationMaxes: newModificationMaxes } = updateMaxes(
      programSpec,
      trainingMaxes,
      liftRecords,
      {
        program,
        liftOverrides,
        modificationModes,
        modificationMaxes,
        progression: await progressionSettingsFor(repos, settings, customLifts),
        endOfMacrocycle: true,
      },
    );
    return { maxes, skipped, modificationLifts, modificationMaxes, newModificationMaxes };
  }

  async initializeFirstMacrocycle(
    repos: Pick<
      MacrocycleRepos,
      'macrocycle' | 'macrocycleDashboard' | 'macrocycleScheduledWorkout' | 'liftingProgramSpec' | 'userSettings' | 'importBatch'
    >,
    program: string,
    dto: { macrocycleDate?: string; lengthWeeks?: number } = {},
  ): Promise<MacrocycleGenerationResult> {
    // It creates the first macrocycle row, so it takes the macrocycle lock (decision 13).
    await lockForMacrocycleWrite(repos);
    await assertMacrocycleLength(repos, program, dto.lengthWeeks);
    // Guard: fail fast if a macrocycle already exists for this user+program
    try {
      await repos.macrocycleDashboard.getMacrocycleDashboard(program);
      throw new RequestConflictError(`A macrocycle for "${program}" already exists.`);
    } catch (e) {
      if (!(e instanceof ProgramNotFoundError)) throw e;
      // ProgramNotFoundError is expected — no macrocycle exists yet, proceed
    }

    const defaults = PROGRAM_DEFAULTS[program] ??
      (isCustomProgramId(program) ? { macrocycleUnit: 'week', programType: 'custom' } : null);
    if (!defaults) {
      throw new InvalidRequestError(`Unknown program: "${program}"`);
    }

    const macrocycleDate = dto.macrocycleDate ? new Date(dto.macrocycleDate) : new Date();
    const weekdayName = weekdayOf(macrocycleDate);

    // 1 for a program with no history; after imported history, the number past it (ADR-042).
    const macrocycleNum = await nextMacrocycleNumber(repos, program, null);
    const dashboard: MacrocycleDashboard = {
      program,
      macrocycleUnit: defaults.macrocycleUnit,
      macrocycleNum,
      macrocycleDate,
      sheetName: `${program}_Cycle_${macrocycleNum}_${formatDateYYYYMMDD(macrocycleDate)}`,
      macrocycleStartWeekday: weekdayName,
      programType: defaults.programType,
    };

    const [settings, baseSpec] = await Promise.all([
      repos.userSettings.getSettings(),
      repos.liftingProgramSpec.getProgramSpec(program),
    ]);
    const programSpec = withMacrocycleLength(baseSpec, dto.lengthWeeks);
    await repos.macrocycle.create({
      program,
      macrocycleNum,
      startDate: toUTCMidnight(macrocycleDate),
      status: 'in-progress',
      origin: 'live',
      ...(dto.lengthWeeks !== undefined ? { lengthWeeks: dto.lengthWeeks } : {}),
    });
    // Without a schedule, or a seeded spec, this clears any rows a deleted macrocycle left.
    const scheduledWorkouts = await saveScheduledDates(repos, program, dashboard.macrocycleNum, dashboard.macrocycleDate, programSpec, settings.workoutSchedule, this.logger);
    await repos.macrocycleDashboard.saveMacrocycleDashboard(dashboard);
    // A first macrocycle dated before imported history sorts among it (#1199).
    const changes = await renumberProgram(repos, program);
    return {
      dashboard: { ...dashboard, macrocycleNum: changes.get(macrocycleNum) ?? macrocycleNum },
      programSpec,
      scheduledWorkouts,
    };
  }

  /**
   * Re-dates the current macrocycle by the saved schedule, or takes its unlogged workouts out of
   * schedule mode when none is saved (issue #1032). A schedule otherwise dates a macrocycle only
   * when it starts. See {@link redatedScheduledWorkouts} for what keeps its date.
   */
  async redateCurrentMacrocycle(
    repos: Pick<
      RepositoryBundle,
      | 'macrocycle'
      | 'macrocycleDashboard'
      | 'macrocycleScheduledWorkout'
      | 'liftingProgramSpec'
      | 'liftRecord'
      | 'userSettings'
      | 'workoutDateOverride'
      | 'workoutSkipOverride'
    >,
    program: string,
    today: Date,
  ): Promise<RedateMacrocycleResponse> {
    // An import holding the lock is a 409 at once, as for any macrocycle write (decision 13). Then
    // it takes the lock exclusively, waiting out page writes in flight: it decides which workouts
    // keep their rows from what is logged, skipped and rescheduled, so none of those may land
    // between its reads and its write.
    await lockForMacrocycleWrite(repos);
    await lockForRenumbering(repos);
    const dashboard = await dashboardOrNull(repos, program);
    if (!dashboard) return { macrocycleNum: null, scheduled: false, redated: 0, firstDate: null, kept: 0 };
    const { macrocycleNum } = dashboard;
    const row = await repos.macrocycle.findByNumber(program, macrocycleNum);
    if (row) assertMacrocycleWritable(program, row);
    // One after another: the request's queries share one transaction's connection.
    const programSpec = withMacrocycleLength(await repos.liftingProgramSpec.getProgramSpec(program), row?.lengthWeeks);
    const { workoutSchedule } = await repos.userSettings.getSettings();
    const rows = await repos.macrocycleScheduledWorkout.getScheduledWorkouts(program, macrocycleNum);
    const logged = await repos.liftRecord.getLoggedWorkoutNums(program, macrocycleNum);
    const skipped = await repos.workoutSkipOverride.getSkipsForMacrocycle(program, macrocycleNum);
    const overrides = await repos.workoutDateOverride.getOverridesForMacrocycle(program, macrocycleNum);
    const done = new Set([...logged, ...skipped]);
    const result = redatedScheduledWorkouts(
      program,
      programSpec,
      { rows, done, rescheduled: new Set(overrides.keys()), workoutSchedule, macrocycleDate: dashboard.macrocycleDate, from: today },
      this.logger,
    );
    if (!result) throw new InternalServerErrorException('The schedule could not date the remaining workouts.');
    await repos.macrocycleScheduledWorkout.saveScheduledWorkouts(program, macrocycleNum, result.rows);
    const kept = result.rows.filter((r) => done.has(r.workoutNum)).length;
    const first = result.redated[0];
    this.logger.log(
      { program, macrocycleNum, scheduled: workoutSchedule !== null, redated: result.redated.length, kept, rowsBefore: rows.length, rowsAfter: result.rows.length },
      'Re-dated the current macrocycle (#1032)',
    );
    return {
      macrocycleNum,
      scheduled: workoutSchedule !== null,
      redated: result.redated.length,
      firstDate: first ? toIsoDate(first.scheduledDate) : null,
      kept,
    };
  }

  /**
   * Deletes the current macrocycle for a program and every row scoped to it: the
   * MacrocycleDashboard, all TrainingMax rows, all TrainingMaxHistory entries, every own max of a
   * lift modification (the modifications themselves stay), and for every
   * macrocycle number except imported ones, its LiftRecord, MacrocycleScheduledWorkout,
   * workout date, skip and lift override, saved focus choice (FocusDayState) and Macrocycle
   * rows. Imported macrocycles are history and stay with their records (ADR-042). Deliberately leaves
   * UserSettings.activeProgram untouched — that field is independent of macrocycle
   * existence and is used by switchProgram's routing. Focus blocks and the focus budget
   * stay too: they are dated plans that outlive a macrocycle, like strength goals.
   *
   * The per-workout rows go for every number but the imported ones, not just the deleted
   * one, because re-initializing takes the first number past what's left: an override left
   * on a legacy number would otherwise reappear on a later macrocycle given it (issue #1084).
   *
   * getMacrocycleDashboard(program) is called first because it throws
   * ProgramNotFoundError (-> 404) when nothing exists, giving a free "nothing to
   * delete" response with no new error-handling code — mirrors the guard
   * initializeFirstMacrocycle uses to detect "no macrocycle yet".
   *
   * The deletes run one after another. repos.forUser() binds them all to the
   * interactive-transaction Prisma client RlsInterceptor holds for this request, which has
   * one connection, so a Promise.all would not run them in parallel: Prisma 5 queues
   * concurrent calls on it, as the reads elsewhere in this file rely on (#1335). Prisma's
   * newer transaction API refuses a call while a multi-statement write runs on the same
   * transaction, so writes here stay sequential. Atomicity across all of them is guaranteed
   * by that same request transaction, independent of the order below.
   */
  async deleteCurrentMacrocycle(
    repos: Pick<
      RepositoryBundle,
      'macrocycle' | 'macrocycleDashboard' | 'trainingMax' | 'trainingMaxHistory' | 'importBatch' | 'liftModification'
    >,
    program: string,
  ): Promise<void> {
    // It removes macrocycle rows, so it takes the macrocycle lock (decision 13).
    await lockForMacrocycleWrite(repos);
    await repos.macrocycleDashboard.getMacrocycleDashboard(program);
    // Imported history survives a delete with its records (proposal decision 2); `live` and
    // `legacy` macrocycles go, from every table that holds a number.
    const keep = (await repos.macrocycle.list(program))
      .filter((m) => m.origin === 'imported')
      .map((m) => m.macrocycleNum);

    // History goes whole, own-max entries included (#1153).
    await repos.trainingMaxHistory.deleteAllHistory(program);
    await repos.trainingMax.deleteAllTrainingMaxes(program);
    // Own maxes go with the lift's, or they would come back on the next macrocycle 1. The
    // modifications stay, since they belong to the user, like custom lifts (#1153).
    await repos.liftModification.deleteAllMaxes(program);
    // One delete over every table that holds a number, the dashboard's included.
    await repos.macrocycle.deleteAllExcept(program, keep);
    // Batch keys on a deleted number would undo whichever macrocycle takes that number next.
    await forgetBatchKeys(repos, program, { except: keep });
    // The imported history left closes up to 1..N (#1199).
    await renumberProgram(repos, program);
  }

  async recalculateMaxes(
    repos: MacrocycleRepos,
    program: string,
  ): Promise<{ maxes: TrainingMax[]; flagged: MaxReductionFlag[]; skipped: SkippedLift[] }> {
    const dashboard = await repos.macrocycleDashboard.getMacrocycleDashboard(program);
    const [programSpec, trainingMaxes, liftRecords, liftOverrides] = await Promise.all([
      macrocycleProgramSpec(repos, program, dashboard.macrocycleNum),
      repos.trainingMax.getTrainingMaxes(program),
      repos.liftRecord.getLiftRecords(program, dashboard.macrocycleNum),
      repos.workoutLiftOverride.getOverridesForMacrocycle(program, dashboard.macrocycleNum),
    ]);

    const { modes: modificationModes, lifts: modificationLifts } = await modificationModesFor(repos, liftRecords);
    const modificationMaxes = await ownMaxesFor(repos, program, liftRecords, modificationModes);
    const result = updateMaxes(programSpec, trainingMaxes, liftRecords, {
      program,
      liftOverrides,
      modificationModes,
      modificationMaxes,
      progression: await progressionSettingsFor(
        repos,
        await repos.userSettings.getSettings(),
        await repos.customLift.list(),
      ),
    });
    this.warnSkipped(program, dashboard.macrocycleNum, result.skipped);
    await repos.trainingMax.saveTrainingMaxes(program, result.maxes);

    const historyEntries = buildHistoryEntries(trainingMaxes, result.maxes, dashboard.macrocycleDate, 'program');
    if (historyEntries.length > 0) {
      await repos.trainingMaxHistory.appendHistoryEntries(program, historyEntries);
    }
    await saveOwnMaxes(repos, program, modificationLifts, modificationMaxes, result.modificationMaxes, dashboard.macrocycleDate, 'program');

    return result;
  }

  /**
   * One warning per lift whose logged sets progressed nothing: no training max (#1150), or no rep
   * target for its type off-program (#1211). Logged with the lift's id, since records spell it
   * several ways.
   */
  private warnSkipped(program: string, macrocycleNum: number, skipped: SkippedLift[]): void {
    for (const { lift, reason } of skipped) {
      this.logger.warn(
        { program, macrocycleNum, lift, liftId: liftIdFor(lift), reason },
        'updateMaxes skipped a lift with logged sets: it has no training max, no spec row, or no rep target (#1150, #1211)',
      );
    }
  }
}
