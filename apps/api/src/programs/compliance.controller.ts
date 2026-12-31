import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  complianceWindowStart,
  computeCompliance,
  noScheduleWorkoutDateUTC,
  parseIsoDate,
  programWorkoutKeys,
  skipReasonCounts,
  toIsoDate,
  withMacrocycleLength,
  type ComplianceWorkout,
  type LiftingProgramSpec,
} from '@lifting-logbook/core';
import type { ComplianceResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseToday } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { dashboardOrNull, datesAsRead, ensureCurrentRow, statusAsRead } from './macrocycle-history.util';

/**
 * The last day a macrocycle's workouts can be due on, or null while it runs. Its end date, else,
 * once it reads as abandoned (no session for 14 days, `statusAsRead`), its last session. The active
 * program's current macrocycle never reads as abandoned, so a long break there still counts as
 * missed. An ended run's later workouts were never going to happen, and counting them would also
 * count the days twice when the lifter moved to another program.
 */
function lastDueDay(row: MacrocycleRow, lastSession: Date | null, activeCurrent: boolean, today: Date): string | null {
  const { endDate } = datesAsRead(row, lastSession ? { first: row.startDate, last: lastSession } : undefined);
  if (endDate) return toIsoDate(endDate);
  if (statusAsRead(row, { current: activeCurrent, lastSession, today }) !== 'abandoned') return null;
  return toIsoDate(lastSession ?? row.startDate);
}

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
): Promise<ComplianceWorkout[]> {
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
    return [{ date, logged, skipped: skip !== undefined, skipReason: skip?.reasonCode ?? null }];
  });
}

/** Program compliance (#3339): the rolling quarter's figure against the lifter's goal, and the skip reasons behind it. */
@Controller('compliance')
export class ComplianceController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /**
   * Rule-331 over every program's macrocycles that reach into the window, and rule-333 over every
   * skip the lifter has. The reads run one macrocycle at a time: they share the request's
   * transaction, and a failed one fails the request rather than understating the figure.
   */
  @Get()
  async getCompliance(@Query('today') todayParam: string | undefined, @CurrentUser() user: AuthUser): Promise<ComplianceResponse> {
    const today = parseToday(todayParam);
    const windowStart = complianceWindowStart(today);
    const todayDate = parseIsoDate(today);
    const repos = await this.factory.forUser(user);
    const settings = await repos.userSettings.getSettings();
    const active = settings.activeProgram ? await dashboardOrNull(repos, settings.activeProgram) : null;
    // A macrocycle the previous API revision started has no row until a page makes it one.
    if (active) await ensureCurrentRow(repos, active);
    const [rows, skips] = await Promise.all([repos.macrocycle.listAll(), repos.workoutSkipOverride.listAllSkips()]);

    const programs = new Map<string, { spec: LiftingProgramSpec[]; lastSessions: Map<number, Date> }>();
    const workouts: ComplianceWorkout[] = [];
    for (const row of rows) {
      if (row.program === NON_CYCLE_PROGRAM || toIsoDate(row.startDate) > today) continue;
      let program = programs.get(row.program);
      if (!program) {
        const spec = await repos.liftingProgramSpec.getProgramSpec(row.program);
        const ranges = await repos.liftRecord.getMacrocycleDateRanges(row.program);
        program = { spec, lastSessions: new Map([...ranges].map(([num, range]) => [num, range.last])) };
        programs.set(row.program, program);
      }
      const activeCurrent = active?.program === row.program && active.macrocycleNum === row.macrocycleNum;
      const lastDue = lastDueDay(row, program.lastSessions.get(row.macrocycleNum) ?? null, activeCurrent, todayDate);
      if (lastDue !== null && lastDue < windowStart) continue;
      const spec = withMacrocycleLength(program.spec, row.lengthWeeks);
      if (spec.length === 0) continue;
      workouts.push(...(await macrocycleWorkouts(repos, row, spec, lastDue)));
    }

    const compliance = computeCompliance(workouts, today);
    const reasons = skipReasonCounts(
      skips
        .filter((s) => s.program !== NON_CYCLE_PROGRAM)
        .map((s) => ({ macrocycleKey: `${s.program}:${s.macrocycleNum}`, reason: s.reasonCode })),
    );
    return { ...compliance, goal: settings.complianceGoal, reasons };
  }
}
