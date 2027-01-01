import { Controller, Get, Inject, Logger, Query } from '@nestjs/common';
import {
  complianceWindowStart,
  computeCompliance,
  noScheduleWorkoutDateUTC,
  programWorkoutKeys,
  skipReasonCounts,
  toIsoDate,
  withMacrocycleLength,
  type ComplianceWorkout,
  type LiftingProgramSpec,
} from '@lifting-logbook/core';
import type { ComplianceMissedWorkoutResponse, ComplianceResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseToday } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { dashboardOrNull, datesAsRead, ensureCurrentRow } from './macrocycle-history.util';

/**
 * The last day a macrocycle's workouts can be due on, or null while it runs. Its end date; else
 * null for the active program's current macrocycle while it is in progress, so a long break there
 * still counts as missed; else its last session, or its start with none. That covers a run left
 * unended when the lifter moved to another program, from the day they moved, and one given a final
 * status without an end date. An ended run's later workouts were never going to happen, and
 * counting them would also count the days twice when the lifter moved to another program.
 */
function lastDueDay(row: MacrocycleRow, lastSession: Date | null, activeCurrent: boolean): string | null {
  const { endDate } = datesAsRead(row, lastSession ? { first: row.startDate, last: lastSession } : undefined);
  if (endDate) return toIsoDate(endDate);
  if (activeCurrent && row.status === 'in-progress') return null;
  return toIsoDate(lastSession ?? row.startDate);
}

/** A workout compliance counts, with what History needs to name it when it was missed (#3492). */
type NamedWorkout = ComplianceWorkout & Omit<ComplianceMissedWorkoutResponse, 'date' | 'skipReason' | 'skipped'>;

/**
 * Each workout of one macrocycle, dated as the dashboard dates it (`workoutDateResolver` in
 * view-models): the day its sets were first logged, else its reschedule, else its scheduled date,
 * else its spec-relative date. A workout with no sets past `lastDue` is left out.
 */
async function macrocycleWorkouts(
  repos: RepositoryBundle,
  row: MacrocycleRow,
  spec: LiftingProgramSpec[],
  lastDue: string | null,
  current: boolean,
): Promise<NamedWorkout[]> {
  const { program, macrocycleNum } = row;
  const [scheduled, overrides, loggedSetCounts, skips] = await Promise.all([
    repos.macrocycleScheduledWorkout.getScheduledWorkouts(program, macrocycleNum),
    repos.workoutDateOverride.getOverridesForMacrocycle(program, macrocycleNum),
    repos.liftRecord.getLoggedSetCounts(program, macrocycleNum),
    repos.workoutSkipOverride.getSkipReasonsForMacrocycle(program, macrocycleNum),
  ]);
  const loggedDates = new Map<number, string>();
  for (const { workoutNum, firstDate } of loggedSetCounts) {
    const day = toIsoDate(firstDate);
    const first = loggedDates.get(workoutNum);
    if (first === undefined || day < first) loggedDates.set(workoutNum, day);
  }
  const scheduledDates = new Map(scheduled.map((s) => [s.workoutNum, s.scheduledDate]));
  return programWorkoutKeys(program, spec).flatMap(({ week, offset }, i) => {
    const workoutNum = i + 1;
    const loggedDate = loggedDates.get(workoutNum);
    const date =
      loggedDate ??
      toIsoDate(overrides.get(workoutNum) ?? scheduledDates.get(workoutNum) ?? noScheduleWorkoutDateUTC(row.startDate, week, offset));
    const logged = loggedDate !== undefined;
    if (!logged && lastDue !== null && date > lastDue) return [];
    const skip = skips.get(workoutNum);
    return [{ date, logged, skipped: skip !== undefined, skipReason: skip?.reasonCode ?? null, program, macrocycleNum, workoutNum, current }];
  });
}

/** Program compliance (#3339): the rolling quarter's figure against the lifter's goal, and the skip reasons behind it. */
@Controller('compliance')
export class ComplianceController {
  private readonly logger = new Logger(ComplianceController.name);

  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /**
   * Rule-331 over every program's macrocycles that reach into the window, and rule-333 over every
   * skip the lifter has. Macrocycles are read one after another, each one's reads together, all in
   * the request's transaction; a failed read fails the request rather than understating the figure.
   */
  @Get()
  async getCompliance(@Query('today') todayParam: string | undefined, @CurrentUser() user: AuthUser): Promise<ComplianceResponse> {
    const today = parseToday(todayParam);
    const windowStart = complianceWindowStart(today);
    const repos = await this.factory.forUser(user);
    const settings = await repos.userSettings.getSettings();
    const active = settings.activeProgram ? await dashboardOrNull(repos, settings.activeProgram) : null;
    // A macrocycle the previous API revision started has no row until a page makes it one.
    if (active) await ensureCurrentRow(repos, active);
    const [rows, skips] = await Promise.all([repos.macrocycle.listAll(), repos.workoutSkipOverride.listAllSkips()]);

    // Per program: each macrocycle's last session, and the spec, read only once a macrocycle of
    // the program reaches into the window.
    const lastSessions = new Map<string, Map<number, Date>>();
    const specs = new Map<string, LiftingProgramSpec[]>();
    const workouts: NamedWorkout[] = [];
    for (const row of rows) {
      if (row.program === NON_CYCLE_PROGRAM || toIsoDate(row.startDate) > today) continue;
      let sessions = lastSessions.get(row.program);
      if (!sessions) {
        const ranges = await repos.liftRecord.getMacrocycleDateRanges(row.program);
        sessions = new Map([...ranges].map(([num, range]) => [num, range.last]));
        lastSessions.set(row.program, sessions);
      }
      const activeCurrent = active?.program === row.program && active.macrocycleNum === row.macrocycleNum;
      const lastDue = lastDueDay(row, sessions.get(row.macrocycleNum) ?? null, activeCurrent);
      if (lastDue !== null && lastDue < windowStart) continue;
      let programSpec = specs.get(row.program);
      if (!programSpec) {
        programSpec = await repos.liftingProgramSpec.getProgramSpec(row.program);
        specs.set(row.program, programSpec);
      }
      const spec = withMacrocycleLength(programSpec, row.lengthWeeks);
      if (spec.length === 0) {
        // No spec, so no workouts to count: a custom program deleted after this macrocycle ran.
        this.logger.warn(`compliance: macrocycle ${row.macrocycleNum} of program ${row.program} has no program spec; left out`);
        continue;
      }
      workouts.push(...(await macrocycleWorkouts(repos, row, spec, lastDue, activeCurrent)));
    }

    const { missedWorkouts, ...compliance } = computeCompliance(workouts, today);
    const reasons = skipReasonCounts(
      skips
        .filter((s) => s.program !== NON_CYCLE_PROGRAM)
        .map((s) => ({ macrocycleKey: `${s.program}:${s.macrocycleNum}`, reason: s.reasonCode })),
    );
    return {
      ...compliance,
      goal: settings.complianceGoal,
      reasons,
      missedWorkouts: missedWorkouts.map(({ date, program, macrocycleNum, workoutNum, skipReason, skipped, current }) => ({
        date,
        program,
        macrocycleNum,
        workoutNum,
        skipReason: skipReason ?? null,
        skipped,
        current,
      })),
    };
  }
}
