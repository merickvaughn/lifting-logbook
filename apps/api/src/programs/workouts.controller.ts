import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Logger,
  Param,
} from '@nestjs/common';
import {
  LiftRecord,
  applyDayGroups,
  complexIdOf,
  liftIdFor,
  liftOccurrenceKey,
  toIsoDate,
  withMacrocycleLength,
} from '@lifting-logbook/core';
import type { CustomLift, WorkoutResponse } from '@lifting-logbook/types';
import { rowGroupOptOut } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { modificationNamesFor } from '../lifts/lift-modification.util';
import { AuthUser } from '../ports/auth';
import { WorkoutNotFoundError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { ILiftRecordRepository } from '../ports/ILiftRecordRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { isValidWorkoutNum, toWorkoutResponse } from './mappers';
import { currentMacrocycleOrFirst, resolveWorkoutDay } from './workout-day.util';
import { dayLiftsOf, loadStandingSwaps, plannedOverrides, standingSwapStates } from './standing-swaps.util';
import { dayGroupLiftKey } from './program-day-group.util';
import { macrocycleIdFor } from './macrocycle-history.util';
import { withBuiltInComplexes } from '../lifts/barbell-complex.util';

@Controller('programs/:program')
export class WorkoutsController {
  private readonly logger = new Logger(WorkoutsController.name);

  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  @Get('workouts/:workoutNum')
  async getWorkout(
    @Param('program') program: string,
    @Param('workoutNum') workoutNumParam: string,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkoutResponse> {
    const workoutNum = Number.parseInt(workoutNumParam, 10);
    if (!isValidWorkoutNum(workoutNum)) {
      throw new BadRequestException('workoutNum must be a positive integer');
    }
    const repos = await this.factory.forUser(user);
    const { workout, macrocycleScheduledWorkout, liftingProgramSpec, workoutDateOverride, workoutLiftOverride, workoutSkipOverride } =
      repos;
    // The shared macrocycle lock, before the current number is read, so the number and the id
    // returned below can't straddle an import's renumbering. While an import holds it, the read
    // still succeeds but returns no id, and the page's writes go without one (#1198).
    const locked = await repos.macrocycle.tryLockShared();
    const dashboard = await currentMacrocycleOrFirst(repos, program);
    // As this macrocycle runs it, with any length chosen for it (#2675). The row is read once,
    // for the length here and the id returned below.
    const row = await repos.macrocycle.findByNumber(program, dashboard.macrocycleNum);
    const spec = withMacrocycleLength(await liftingProgramSpec.getProgramSpec(program), row?.lengthWeeks);
    // Read at most once, when the standing swaps or a day group's members need them (#2288).
    let customLiftsRead: Promise<CustomLift[]> | undefined;
    const readCustomLifts = () => (customLiftsRead ??= repos.customLift.list());
    const [records, overrideDate, storedOverrides, scheduledWorkouts, skipReasons, ended, programDayGroups, swapFor] = await Promise.all([
      // fallback-covered-by: apps/api/src/programs/workouts.controller.spec.ts
      workout
        .getWorkout(program, dashboard.macrocycleNum, workoutNum)
        .catch((err: unknown) => {
          // Upcoming workouts have no logged records yet — treat as empty.
          if (err instanceof WorkoutNotFoundError) return [] as LiftRecord[];
          throw err;
        }),
      workoutDateOverride.getOverride(program, dashboard.macrocycleNum, workoutNum),
      workoutLiftOverride.getOverrides(program, dashboard.macrocycleNum, workoutNum),
      macrocycleScheduledWorkout.getScheduledWorkouts(program, dashboard.macrocycleNum),
      // A failed skip read fails the workout read, as `withLastSessions` does (#1288). It isn't
      // caught and read as no skips: the request runs in one RLS transaction, which a failed
      // statement aborts, so the request can't carry on past it. Every later query would fail,
      // or the commit would roll back a macrocycle row `macrocycleIdFor` created. A savepoint
      // could keep the fallback, but only for this read; failing matches the request's others.
      workoutSkipOverride.getSkipReasonsForMacrocycle(program, dashboard.macrocycleNum),
      // Whether the lifter ended it (#2850); a failed read fails the request, as the skip read does.
      repos.workoutEndMark.getEndedForMacrocycle(program, dashboard.macrocycleNum),
      repos.programDayGroup.list(program),
      loadStandingSwaps(repos, { customLifts: readCustomLifts }),
    ]);
    // The lifter's standing swaps count as the workout's own until a set is logged (#2288).
    const { overrides: liftOverrides, swaps: standingSwaps } = plannedOverrides(
      dayLiftsOf(program, workoutNum, spec),
      storedOverrides,
      swapFor,
      records.length > 0,
    );
    const scheduledWorkout = scheduledWorkouts.find((s) => s.workoutNum === workoutNum);
    const scheduledDate = scheduledWorkout?.scheduledDate;

    // The workout's day and planned lifts (see resolveWorkoutDay): shared with the focus
    // plan, so focus overlap is judged against the lifts listed here. The key's `offset`
    // feeds the no-schedule detail date (issues #745, #1014). A scheduled workout past
    // the program's last day has no key, and so no day to plan; any sets logged against
    // it are still listed.
    const { workoutKey, week, planned: dayPlanned, renamed, removed, combined, duplicates } = resolveWorkoutDay(
      program,
      workoutNum,
      spec,
      scheduledWorkouts,
      liftOverrides,
    );
    // The program-day groups of this workout's day (#1743), less any it opted out of with an
    // `ungroup` override, applied after its swaps, removes and adds, so they group the members it
    // has. The custom lifts are read only when there is a group, to match a member by its id.
    // An `ungroup` override naming a row group (`rowGroupOptOut`) splits that row group on this
    // workout only (#1846), before the program-day groups are applied, so they may take its letter.
    // The split group's timing (#2064) goes with it.
    const optedOut = new Set(liftOverrides.filter((o) => o.action === 'ungroup').map((o) => o.lift));
    const rowPlanned = dayPlanned.map(({ group, groupTiming, ...lift }) =>
      group !== undefined && !optedOut.has(rowGroupOptOut(group))
        ? { ...lift, group, ...(groupTiming !== undefined && { groupTiming }) }
        : lift,
    );
    const dayGroups = workoutKey
      ? programDayGroups.filter((g) => g.offset === workoutKey.offset && !optedOut.has(g.id))
      : [];
    const customLifts = dayGroups.length > 0 ? await readCustomLifts() : [];
    const planned =
      dayGroups.length > 0 ? applyDayGroups(rowPlanned, dayGroups, (lift) => dayGroupLiftKey(lift, customLifts)) : rowPlanned;
    if (!workoutKey) {
      // Structured, so it is a plain `| json` query in Loki. It fires only when such a
      // workout is opened directly, since the web never links to one. The macrocycle
      // dashboard warns once per load for every macrocycle still carrying such rows.
      this.logger.warn(
        { program, macrocycleNum: dashboard.macrocycleNum, workoutNum, week },
        'Scheduled workout has no program day, so it plans no lifts (#1023)',
      );
    }

    // One pass decides both the plan and where each logged set belongs, so a swap
    // cannot be followed through its chain for one and a single hop for the other.
    // Removed lifts' records are dropped here; replaced lifts' are regrouped inside
    // the mapper (`renamedLifts`) rather than renamed on the records, so each set's
    // `id` is still built from the row as stored (issue #978).
    // A record stored by catalog id goes with its lift too (#1118). A set logged in a complex
    // stays: removing the lift from the day removes its own sets, not the complex's (#1496).
    // Each by lift occurrence: removing one occurrence of a lift the day lists twice hides that
    // occurrence's sets only (#1637).
    const removedIds = new Set(
      [...removed.values()].map(({ lift, occurrence }) => liftOccurrenceKey(liftIdFor(lift), occurrence)),
    );
    const adjustedRecords = records.filter((r) => {
      if (r.complex && r.complexRound != null) return true;
      const key = liftOccurrenceKey(r.lift, r.occurrence);
      return !removed.has(key) && !removedIds.has(key);
    });

    // macrocycleDate is absent only on the ProgramNotFoundError fallback ({ macrocycleNum: 1 }),
    // where the spec is empty so the workoutNum guard above already 400'd. When
    // present it anchors the no-schedule detail date to the same macrocycle start the
    // dashboard card derives its date from (issue #745).
    const macrocycleStartDate = 'macrocycleDate' in dashboard ? dashboard.macrocycleDate : undefined;

    const macrocycleId =
      locked && 'macrocycleDate' in dashboard ? (row?.id ?? (await macrocycleIdFor(repos, dashboard))) : undefined;
    // A planned complex slot takes the sets logged in its complex, which name it (#1496). Read only
    // for a day that plans one.
    const complexNames = planned.some(({ lift }) => complexIdOf(lift) !== undefined)
      ? new Map(withBuiltInComplexes(await repos.barbellComplex.list()).map((c) => [c.id, c.name]))
      : undefined;
    const grouped = toWorkoutResponse(program, dashboard.macrocycleNum, workoutNum, week, adjustedRecords, {
      overrideDate: overrideDate ?? undefined,
      plannedLifts: planned,
      scheduledDate,
      skipped: skipReasons.has(workoutNum),
      macrocycleStartDate,
      // The day's offset, or null: no key means the program has no day for it.
      offset: workoutKey ? workoutKey.offset : null,
      renamedLifts: renamed,
      combinedLifts: combined,
      duplicateLifts: duplicates,
      modificationNames: await modificationNamesFor(repos, adjustedRecords),
      complexNames,
    });
    const response = await this.withLastSessions(repos.liftRecord, program, dashboard.macrocycleNum, grouped);
    // Which lifts the page may offer a swap for, and which have one (#2288). None once a set is
    // logged, or for a lifter with no equipment saved.
    if (swapFor !== undefined && records.length === 0) {
      const states = standingSwapStates(planned, storedOverrides, standingSwaps);
      response.lifts = response.lifts.map((l) => {
        const standingSwap = states.get(liftOccurrenceKey(l.lift, l.occurrence));
        return standingSwap ? { ...l, standingSwap } : l;
      });
    }
    const skip = skipReasons.get(workoutNum);
    return {
      ...response,
      ...(macrocycleId && { macrocycleId }),
      ...(skip?.reason && { skipReason: skip.reason }),
      ...(skip?.reasonCode && { skipReasonCode: skip.reasonCode }),
      ended: ended.has(workoutNum),
    };
  }

  /**
   * The workout with each lift's `lastSession`, which a `double` lift plans from (#1252): read
   * here, in the workout's own transaction, so the web doesn't fetch the macrocycle's records for
   * it. A failed read fails the workout read, as its other queries do: it can't be caught and
   * skipped, since a failed statement aborts the request's RLS transaction, and with it any row
   * `macrocycleIdFor` created.
   */
  private async withLastSessions(
    liftRecord: ILiftRecordRepository,
    program: string,
    macrocycleNum: number,
    workout: WorkoutResponse,
  ): Promise<WorkoutResponse> {
    if (workout.lifts.length === 0) return workout;
    // The rescheduled date when there is one, as the web's `effectiveDateOf`: not a fallback.
    // fallback-covered-by: apps/api/src/programs/workouts.controller.spec.ts
    const day = workout.overrideDate ?? workout.date;
    const sessions = await liftRecord.getLastSessions(
      program,
      macrocycleNum,
      workout.lifts.map((l) => l.lift),
      { workoutNum: workout.workoutNum, through: new Date(`${day}T00:00:00.000Z`) },
    );
    if (sessions.size === 0) return workout;
    const lifts = workout.lifts.map((wl) => {
      const sets = sessions.get(liftIdFor(wl.lift));
      if (!sets) return wl;
      const latest = sets.reduce((a, b) => (b.date > a.date ? b : a));
      return { ...wl, lastSession: { date: toIsoDate(latest.date), reps: sets.map((r) => r.reps) } };
    });
    return { ...workout, lifts };
  }
}
