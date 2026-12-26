import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Patch,
} from '@nestjs/common';
import { programLengthWeeks } from '@lifting-logbook/core';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { isValidWorkoutNum, workoutKeyForWorkoutNum } from './mappers';
import { assertMacrocycleWritable, checkMacrocycleId, rekeyMovedSets } from './macrocycle-history.util';
import { RescheduleDto } from './reschedule.dto';

import { macrocycleProgramSpec } from './macrocycle-spec.util';

@Controller('programs/:program')
export class RescheduleController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  @Patch('macrocycles/:macrocycleNum/workouts/:workoutNum/reschedule')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reschedule(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @Body() dto: RescheduleDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<void> {
    const macrocycleNum = Number.parseInt(macrocycleNumParam, 10);
    const workoutNum = Number.parseInt(workoutNumParam, 10);

    if (!Number.isInteger(macrocycleNum) || macrocycleNum < 1) {
      throw new BadRequestException('macrocycleNum must be a positive integer');
    }
    if (!isValidWorkoutNum(workoutNum)) {
      throw new BadRequestException('workoutNum must be a positive integer');
    }

    const repos = await this.factory.forUser(user);
    const { macrocycleDashboard, workoutDateOverride } = repos;

    // As the macrocycle runs it, with any length chosen for it (#2675).
    const spec = await macrocycleProgramSpec(repos, program, macrocycleNum);
    if (spec.length === 0) {
      throw new NotFoundException(`Program '${program}' not found`);
    }

    // Reject a workoutNum past the program's spec-derived canonical length, via the
    // same workoutKeyForWorkoutNum helper the GET workout endpoint uses. (GET also
    // serves a scheduled row past the program's last day as a workout with no
    // planned lifts, so its bound is marginally looser. Such a row is left by a
    // macrocycle scheduled before #1023, or by a program that has since lost days.)
    // Without this an override is upserted for a workoutNum that maps to no real workout
    // day and is silently never surfaced (204 success, no visible effect).
    if (workoutKeyForWorkoutNum(spec, workoutNum, program) === undefined) {
      throw new BadRequestException(
        `workoutNum ${workoutNum} exceeds the program's ${programLengthWeeks(program, spec)}-week schedule`,
      );
    }

    // No id is a 400, an id for another number is a 409 `macrocycle-moved`, and an imported
    // macrocycle is read-only (409) (ADR-042).
    const idRow = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'PATCH reschedule');
    assertMacrocycleWritable(program, idRow);

    // getMacrocycleDashboard throws ProgramNotFoundError when the program has no macrocycle.
    // Its macrocycleNum is the *active* macrocycle, and the entire read model (GET workout,
    // macrocycle dashboard, getOverride) reads only that macrocycle — an override written for
    // any other macrocycleNum is dead data the client can never see. Reject a non-active
    // macrocycleNum rather than accept a 204-with-no-effect reschedule.
    const dashboard = await macrocycleDashboard.getMacrocycleDashboard(program);
    if (macrocycleNum !== dashboard.macrocycleNum) {
      throw new BadRequestException(
        `macrocycleNum ${macrocycleNum} is not the active macrocycle (${dashboard.macrocycleNum})`,
      );
    }

    // Append explicit UTC midnight so the YYYY-MM-DD string is stored as the correct calendar day
    // regardless of the server's local timezone.
    const newDate = new Date(dto.newDate + 'T00:00:00Z');
    await workoutDateOverride.upsertOverride(program, macrocycleNum, workoutNum, newDate);
    // The sets already logged move with the workout, so History lists them on the day it shows
    // (#1997). Both writes are in the request's transaction: a refused move leaves the override
    // as it was. Training-max history doesn't move: it is written when a macrocycle closes and
    // dated by the next one, not by any workout.
    await repos.liftRecord.moveWorkoutSets(program, macrocycleNum, workoutNum, newDate);
    // An import names each set it created by a key holding its date, so the moved sets' keys move
    // too, in the same transaction, or undoing the import would miss them (#2801).
    await rekeyMovedSets(repos, program, macrocycleNum, (set) =>
      set.workoutNum === workoutNum ? { ...set, date: newDate } : undefined,
    );
  }
}
