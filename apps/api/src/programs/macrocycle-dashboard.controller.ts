import { Controller, Delete, Get, HttpCode, HttpStatus, Inject, Logger, Param } from '@nestjs/common';
import { MacrocycleDashboardResponse, MacrocycleSummaryResponse } from '@lifting-logbook/types';
import { weekTypeForDate } from '@lifting-logbook/core';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { macrocycleProgramSpec } from './macrocycle-spec.util';
import { buildMacrocycleDashboardResponse, scheduleCoverage, toMacrocycleSummaryResponse } from './mappers';
import { dashboardOrNull, datesAsRead, statusAsRead } from './macrocycle-history.util';
import { loadStandingSwaps, plannedOverridesForMacrocycle } from './standing-swaps.util';
import { MacrocycleGenerationService } from './macrocycle-generation.service';

@Controller('programs/:program')
export class MacrocycleDashboardController {
  private readonly logger = new Logger(MacrocycleDashboardController.name);

  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
    private readonly macrocycleGenerationService: MacrocycleGenerationService,
  ) {}

  @Get('macrocycles/current')
  async getCurrentMacrocycle(
    @Param('program') program: string,
    @CurrentUser() user: AuthUser,
  ): Promise<MacrocycleDashboardResponse> {
    const repos = await this.factory.forUser(user);
    const {
      macrocycleDashboard,
      macrocycleScheduledWorkout,
      liftRecord,
      workoutDateOverride,
      workoutSkipOverride,
      workoutLiftOverride,
      workoutEndMark,
    } = repos;

    const dashboard = await macrocycleDashboard.getMacrocycleDashboard(program);
    // As this macrocycle runs it, with any length chosen for it (#2675).
    const programSpec = await macrocycleProgramSpec(repos, program, dashboard.macrocycleNum);
    const [scheduledWorkouts, loggedSetCounts, overrideMap, skippedNums, storedOverrides, swapFor, endedNums] = await Promise.all([
      macrocycleScheduledWorkout.getScheduledWorkouts(program, dashboard.macrocycleNum),
      // Counts per workout and lift, grouped in SQL: the full records were fetched before and
      // reduced to the workout numbers (issue #982). The weekly Done counts read them (#1019).
      liftRecord.getLoggedSetCounts(program, dashboard.macrocycleNum),
      workoutDateOverride.getOverridesForMacrocycle(program, dashboard.macrocycleNum),
      workoutSkipOverride.getSkipsForMacrocycle(program, dashboard.macrocycleNum),
      workoutLiftOverride.getOverridesForMacrocycle(program, dashboard.macrocycleNum),
      loadStandingSwaps(repos),
      // Finished workouts, so a client can tell a started workout left unfinished (#3395).
      workoutEndMark.getEndedForMacrocycle(program, dashboard.macrocycleNum),
    ]);
    const completedWorkoutNums = new Set(loggedSetCounts.map((c) => c.workoutNum));
    // With the standing swaps, so a week's planned sets count the lifts its workouts show (#2288).
    const liftOverrides = plannedOverridesForMacrocycle(program, programSpec, storedOverrides, swapFor, completedWorkoutNums);
    const currentWeekType = weekTypeForDate(program, dashboard.macrocycleDate, programSpec, {
      scheduled: scheduledWorkouts,
      overrides: overrideMap,
    });

    const response = buildMacrocycleDashboardResponse(dashboard, currentWeekType, {
      spec: programSpec,
      scheduled: scheduledWorkouts,
      overrides: overrideMap,
      completedWorkoutNums,
      skippedNums,
      endedNums,
      liftOverrides,
      loggedSetCounts,
    });

    // Since #1023 a macrocycle's scheduled rows are exactly its program's days (ADR-037).
    // Rows past the last day are left off the dashboard, and days with no row are
    // dated spec-relatively. Either marks a macrocycle scheduled before #1023, or a
    // program whose days changed mid-macrocycle. The web never links to such a row, so
    // this is the one place that sees it. The log is structured, so how often such
    // macrocycles are loaded is a plain `| json` count in Loki. It can't name the macrocycle;
    // saving the schedule with re-dating on repairs it (#1032, ADR-037 amendment).
    if (scheduledWorkouts.length > 0) {
      const { pastLastDay, unscheduledDays } = scheduleCoverage(dashboard.program, programSpec, scheduledWorkouts);
      if (pastLastDay.length > 0 || unscheduledDays > 0) {
        this.logger.warn(
          { program, macrocycleNum: dashboard.macrocycleNum, pastLastDay: pastLastDay.length, unscheduledDays },
          'Scheduled workouts do not match the program days (#1023)',
        );
      }
    }
    return response;
  }

  /**
   * Every macrocycle of the program, past and current, in start-date order, each with its
   * stable id (ADR-042). Dates and sessions come from one grouped query, so this reads no sets.
   */
  @Get('macrocycles')
  async listMacrocycles(
    @Param('program') program: string,
    @CurrentUser() user: AuthUser,
  ): Promise<MacrocycleSummaryResponse[]> {
    const repos = await this.factory.forUser(user);
    const [rows, dateRanges, dashboard] = await Promise.all([
      repos.macrocycle.list(program),
      repos.liftRecord.getMacrocycleDateRanges(program),
      dashboardOrNull(repos, program),
    ]);
    const today = new Date();
    return rows.map((row) => {
      const current = dashboard?.macrocycleNum === row.macrocycleNum;
      const sets = dateRanges.get(row.macrocycleNum);
      return toMacrocycleSummaryResponse(
        { ...row, ...datesAsRead(row, sets) },
        current,
        statusAsRead(row, { current, lastSession: sets?.last ?? null, today }),
      );
    });
  }

  @Delete('macrocycles/current')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteCurrentMacrocycle(
    @Param('program') program: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    const repos = await this.factory.forUser(user);
    await this.macrocycleGenerationService.deleteCurrentMacrocycle(repos, program);
  }
}
