import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { liftRecordNaturalKey, programWorkoutKeys, toIsoDate } from '@lifting-logbook/core';
import type { LiftRecord } from '@lifting-logbook/core';
import type { AttachableWorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { InvalidRequestError, RecordNotFoundError, RequestConflictError } from '../ports/errors';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { AttachWorkoutDto } from './attach-workout.dto';
import {
  assertMacrocycleWritable,
  checkMacrocycleId,
  forgetNonCycleBatchKeys,
  forgetSetBatchKeys,
  lockForRenumbering,
  notCurrent,
} from './macrocycle-history.util';
import { macrocycleProgramSpec } from './macrocycle-spec.util';

/** A workout's date: its earliest set's. */
function workoutDate(sets: readonly LiftRecord[]): Date {
  return new Date(Math.min(...sets.map((s) => s.date.getTime())));
}

/**
 * Moves a logged workout into a workout of the program's current macrocycle (#2790), so a
 * macrocycle started on a past date can take the training already done since then. The workout is
 * a non-cycle workout or one of another macrocycle (the owner's decision 1, option B). The sets are
 * moved, not copied, so nothing is counted twice. Each keeps its date, lift, weight, reps, notes,
 * group, stages and held state; only its program, macrocycle and workout number change. The
 * macrocycle it leaves keeps its end-of-macrocycle maxes and loses the workout from its history.
 * Logs carry counts only, never lifts or notes.
 */
@Controller('programs/:program/macrocycles/:macrocycleNum')
export class AttachWorkoutController {
  private readonly logger = new Logger(AttachWorkoutController.name);

  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /**
   * The workouts that could move into this macrocycle: every non-cycle workout, and every workout
   * of the user's other macrocycles that aren't imported, dated on or after this macrocycle's
   * start. Newest first. Read-only, so it takes no lock.
   */
  @Get('attachable-workouts')
  async attachable(
    @Param('program') program: string,
    @Param('macrocycleNum', ParseIntPipe) macrocycleNum: number,
    @CurrentUser() user: AuthUser,
  ): Promise<AttachableWorkoutResponse[]> {
    const repos = await this.factory.forUser(user);
    const target = await repos.macrocycle.findByNumber(program, macrocycleNum);
    if (!target) throw new RecordNotFoundError(`Macrocycle ${macrocycleNum} of ${program} not found`);
    const sources = (await repos.macrocycle.listAll()).filter(
      (row) =>
        row.id !== target.id &&
        row.origin !== 'imported' &&
        (row.endDate === null || row.endDate.getTime() >= target.startDate.getTime()),
    );
    // Counted by grouped queries, not by reading every set (#982, #1019): the non-cycle macrocycle
    // never ends, so it is always a candidate, and holds every non-cycle set the user has logged.
    const counted = await Promise.all(
      sources.map(async (source) => ({
        source,
        counts: await repos.liftRecord.getLoggedSetCounts(source.program, source.macrocycleNum),
      })),
    );
    const found: AttachableWorkoutResponse[] = [];
    for (const { source, counts } of counted) {
      const byWorkout = new Map<number, { date: Date; sets: number }>();
      for (const { workoutNum, firstDate, sets } of counts) {
        const seen = byWorkout.get(workoutNum);
        if (!seen) byWorkout.set(workoutNum, { date: firstDate, sets });
        else byWorkout.set(workoutNum, { date: firstDate < seen.date ? firstDate : seen.date, sets: seen.sets + sets });
      }
      for (const [workoutNum, { date, sets }] of byWorkout) {
        if (date.getTime() < target.startDate.getTime()) continue;
        found.push({
          macrocycleId: source.id,
          program: source.program,
          macrocycleNum: source.macrocycleNum,
          workoutNum,
          date: toIsoDate(date),
          sets,
        });
      }
    }
    return found.sort((a, b) => b.date.localeCompare(a.date) || a.program.localeCompare(b.program) || b.workoutNum - a.workoutNum);
  }

  @Post('workouts/:workoutNum/attach')
  @HttpCode(HttpStatus.NO_CONTENT)
  async attach(
    @Param('program') program: string,
    @Param('macrocycleNum', ParseIntPipe) macrocycleNum: number,
    @Param('workoutNum', ParseIntPipe) workoutNum: number,
    @Body() body: AttachWorkoutDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<void> {
    const repos = await this.factory.forUser(user);
    // Held exclusively, as starting a non-cycle workout holds it: the move frees a workout number
    // and fills a program workout, so no page write or import may land between the checks and
    // the writes.
    await lockForRenumbering(repos);
    const row = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'POST workouts/:workoutNum/attach', {
      locked: true,
    });
    assertMacrocycleWritable(program, row);
    // Only the current macrocycle: an earlier one's end-of-macrocycle maxes are already set.
    const dashboard = await repos.macrocycleDashboard.getMacrocycleDashboard(program);
    if (dashboard.macrocycleNum !== macrocycleNum) throw notCurrent(program, dashboard.macrocycleNum);

    const spec = await macrocycleProgramSpec(repos, program, macrocycleNum);
    const workouts = programWorkoutKeys(program, spec).length;
    if (workoutNum < 1 || workoutNum > workouts) {
      throw new InvalidRequestError(`Workout ${workoutNum} isn't one of this macrocycle's ${workouts} workouts.`);
    }

    const source = await this.source(repos, row, body);
    const sets = await repos.liftRecord.getLiftRecords(source.program, source.macrocycleNum, body.sourceWorkoutNum);
    if (sets.length === 0) throw new RecordNotFoundError(`That workout has no sets logged.`);
    const date = workoutDate(sets);
    if (date.getTime() < row.startDate.getTime()) {
      throw new InvalidRequestError(
        `That workout is on ${toIsoDate(date)}, before this macrocycle starts on ${toIsoDate(row.startDate)}. ` +
          'Change the macrocycle’s start date first.',
        { code: 'workout-before-macrocycle' },
      );
    }
    const target = await repos.liftRecord.getLiftRecords(program, macrocycleNum, workoutNum);
    if (target.length > 0) {
      throw new RequestConflictError(`Workout ${workoutNum} already has sets logged. Pick a workout with none.`, {
        code: 'workout-has-sets',
      });
    }

    const keys = sets.map(liftRecordNaturalKey);
    // One request transaction holds both writes, so a failure leaves the workout where it was.
    await repos.liftRecord.deleteLiftRecordsByNaturalKeys(source.program, keys);
    const moved = await repos.liftRecord.appendLiftRecords(
      program,
      sets.map((set) => ({ ...set, program, macrocycleNum, workoutNum })),
    );
    // The append skips a set whose key is taken. The lock and the empty-target check rule that out,
    // but a set deleted at the source and skipped here would be lost, so the request rolls back.
    if (moved !== sets.length) {
      // Its own code and a warning: this is the guard above failing, not an occupied workout.
      this.logger.warn(`attach: append landed ${moved} of ${sets.length} sets into workout ${workoutNum}; rolled back`);
      throw new RequestConflictError(
        `Only ${moved} of the workout’s ${sets.length} sets could move into workout ${workoutNum}. Nothing was moved.`,
        { code: 'workout-move-incomplete' },
      );
    }
    // The lifter did this workout, so a skip saved for it no longer says what happened.
    const skipped = await repos.workoutSkipOverride.getSkipsForMacrocycle(program, macrocycleNum);
    if (skipped.has(workoutNum)) await repos.workoutSkipOverride.unskipWorkout(program, macrocycleNum, workoutNum);
    // An import's undo would otherwise delete a later workout given the freed number or keys.
    const batches =
      source.program === NON_CYCLE_PROGRAM
        ? await forgetNonCycleBatchKeys(repos, keys)
        : await forgetSetBatchKeys(repos, source.program, keys);
    this.logger.log(
      {
        program,
        macrocycleNum,
        workoutNum,
        fromNonCycle: source.program === NON_CYCLE_PROGRAM,
        sets: moved,
        unskipped: skipped.has(workoutNum),
        batches,
      },
      'Moved a logged workout into the current macrocycle (#2790)',
    );
  }

  /** The macrocycle the workout moves from: the user's, not this one, and not imported. */
  private async source(
    repos: Pick<RepositoryBundle, 'macrocycle'>,
    target: MacrocycleRow,
    body: AttachWorkoutDto,
  ): Promise<MacrocycleRow> {
    const source = await repos.macrocycle.findById(body.sourceMacrocycleId);
    if (!source) throw new RecordNotFoundError('That workout’s macrocycle was not found.');
    if (source.id === target.id) {
      throw new InvalidRequestError('That workout is already in this macrocycle.');
    }
    assertMacrocycleWritable(source.program, source);
    return source;
  }
}
