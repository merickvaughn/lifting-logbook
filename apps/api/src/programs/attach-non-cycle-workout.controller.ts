import {
  Body,
  Controller,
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
import { MACROCYCLE_ID_HEADER, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { InvalidRequestError, RequestConflictError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { AttachNonCycleWorkoutDto } from './attach-non-cycle-workout.dto';
import {
  assertMacrocycleWritable,
  checkMacrocycleId,
  forgetNonCycleBatchKeys,
  lockForRenumbering,
  notCurrent,
} from './macrocycle-history.util';
import { macrocycleProgramSpec } from './macrocycle-spec.util';
import { nonCycleWorkout } from './non-cycle.util';

/**
 * Moves a logged non-cycle workout into a workout of the program's current macrocycle (#2790),
 * so a macrocycle started on a past date can take the training already done since then. The sets
 * are moved, not copied, so nothing is counted twice. Each keeps its date, lift, weight, reps,
 * notes, group, stages and held state; only its program, macrocycle and workout number change.
 * Logs carry counts only, never lifts or notes.
 */
@Controller('programs/:program')
export class AttachNonCycleWorkoutController {
  private readonly logger = new Logger(AttachNonCycleWorkoutController.name);

  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Post('macrocycles/:macrocycleNum/workouts/:workoutNum/attach')
  @HttpCode(HttpStatus.NO_CONTENT)
  async attach(
    @Param('program') program: string,
    @Param('macrocycleNum', ParseIntPipe) macrocycleNum: number,
    @Param('workoutNum', ParseIntPipe) workoutNum: number,
    @Body() body: AttachNonCycleWorkoutDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<void> {
    const repos = await this.factory.forUser(user);
    // Held exclusively, as starting a non-cycle workout holds it: the move frees a non-cycle
    // number and fills a program workout, so no page write or import may land between the checks
    // and the writes.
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

    const sets = await nonCycleWorkout(repos, body.nonCycleWorkoutNum);
    const date = sets[0].date;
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
    await repos.liftRecord.deleteLiftRecordsByNaturalKeys(NON_CYCLE_PROGRAM, keys);
    const moved = await repos.liftRecord.appendLiftRecords(
      program,
      sets.map((set) => ({ ...set, program, macrocycleNum, workoutNum })),
    );
    // The lifter did this workout, so a skip saved for it no longer says what happened.
    const skipped = await repos.workoutSkipOverride.getSkipsForMacrocycle(program, macrocycleNum);
    if (skipped.has(workoutNum)) await repos.workoutSkipOverride.unskipWorkout(program, macrocycleNum, workoutNum);
    // An import's undo would otherwise delete a later non-cycle workout given the freed number.
    const batches = await forgetNonCycleBatchKeys(repos, keys);
    this.logger.log(
      { program, macrocycleNum, workoutNum, sets: moved, unskipped: skipped.has(workoutNum), batches },
      'Moved a non-cycle workout into the current macrocycle (#2790)',
    );
  }
}
