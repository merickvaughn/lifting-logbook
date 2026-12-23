import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { programLengthWeeks } from '@lifting-logbook/core';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import type { SkipWorkoutRequest } from '@lifting-logbook/types';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { assertMacrocycleWritable, checkMacrocycleId } from './macrocycle-history.util';
import { isValidWorkoutNum, workoutKeyForWorkoutNum } from './mappers';

class SkipWorkoutDto implements SkipWorkoutRequest {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

import { macrocycleProgramSpec } from './macrocycle-spec.util';

/** The route's macrocycle and workout numbers, or a 400 naming the bad one. */
function parseTarget(macrocycleNumParam: string, workoutNumParam: string): { macrocycleNum: number; workoutNum: number } {
  const macrocycleNum = Number.parseInt(macrocycleNumParam, 10);
  const workoutNum = Number.parseInt(workoutNumParam, 10);
  if (!Number.isInteger(macrocycleNum) || macrocycleNum < 1) {
    throw new BadRequestException('macrocycleNum must be a positive integer');
  }
  if (!isValidWorkoutNum(workoutNum)) {
    throw new BadRequestException('workoutNum must be a positive integer');
  }
  return { macrocycleNum, workoutNum };
}

@Controller('programs/:program')
export class WorkoutSkipController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  @Post('macrocycles/:macrocycleNum/workouts/:workoutNum/skip')
  @HttpCode(HttpStatus.NO_CONTENT)
  async skipWorkout(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @Body() dto: SkipWorkoutDto,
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
    const { workoutSkipOverride } = repos;
    await this.assertActiveInBoundsTarget(program, macrocycleNum, workoutNum, repos, macrocycleId, 'POST skip');
    await workoutSkipOverride.skipWorkout(program, macrocycleNum, workoutNum, dto.reason);
  }

  @Delete('macrocycles/:macrocycleNum/workouts/:workoutNum/skip')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unskipWorkout(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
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
    const { workoutSkipOverride } = repos;
    await this.assertActiveInBoundsTarget(program, macrocycleNum, workoutNum, repos, macrocycleId, 'DELETE skip');
    await workoutSkipOverride.unskipWorkout(program, macrocycleNum, workoutNum);
  }

  /**
   * Marks a workout ended (#2850): Finish workout and End workout call it, so a workout with sets
   * and no mark reads as partly logged (#2797). Marking it again keeps one mark. Here beside skip
   * because it takes the same target checks.
   */
  @Put('macrocycles/:macrocycleNum/workouts/:workoutNum/end')
  @HttpCode(HttpStatus.NO_CONTENT)
  async endWorkout(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<void> {
    const { macrocycleNum, workoutNum } = parseTarget(macrocycleNumParam, workoutNumParam);
    const repos = await this.factory.forUser(user);
    await this.assertActiveInBoundsTarget(program, macrocycleNum, workoutNum, repos, macrocycleId, 'PUT end');
    await repos.workoutEndMark.endWorkout(program, macrocycleNum, workoutNum);
  }

  /** Clears a workout's end mark (#2850), so it reads as partly logged again. */
  @Delete('macrocycles/:macrocycleNum/workouts/:workoutNum/end')
  @HttpCode(HttpStatus.NO_CONTENT)
  async clearEnd(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<void> {
    const { macrocycleNum, workoutNum } = parseTarget(macrocycleNumParam, workoutNumParam);
    const repos = await this.factory.forUser(user);
    await this.assertActiveInBoundsTarget(program, macrocycleNum, workoutNum, repos, macrocycleId, 'DELETE end');
    await repos.workoutEndMark.clearEnd(program, macrocycleNum, workoutNum);
  }

  /**
   * Rejects a skip/unskip target the current-macrocycle read model could never
   * surface, so the endpoint can't silently record dead data (a 204 with no
   * visible effect — the failure mode #773 flagged). Shared by both skip (POST)
   * and unskip (DELETE); mirrors the RescheduleController bounds/macrocycle checks
   * (#773/#775). Order matters — spec (404) → workoutNum bound (400) → imported or
   * unknown macrocycle (409/404, ADR-042) → active macrocycle (400) — so the cheapest,
   * most-specific failure wins and the dashboard is only loaded once the workoutNum is
   * known to be in range.
   */
  private async assertActiveInBoundsTarget(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    repos: RepositoryBundle,
    macrocycleId: string | undefined,
    route: string,
  ): Promise<void> {
    const { macrocycleDashboard } = repos;
    // As the macrocycle runs it, with any length chosen for it (#2675).
    const spec = await macrocycleProgramSpec(repos, program, macrocycleNum);
    if (spec.length === 0) {
      throw new NotFoundException(`Program '${program}' not found`);
    }

    // Reject a workoutNum past the program's spec-derived canonical length, via
    // the same workoutKeyForWorkoutNum helper the GET workout endpoint uses.
    // Without this a skip is recorded for a workoutNum that maps to no real
    // workout day and is silently never surfaced.
    if (workoutKeyForWorkoutNum(spec, workoutNum, program) === undefined) {
      throw new BadRequestException(
        `workoutNum ${workoutNum} exceeds the program's ${programLengthWeeks(program, spec)}-week schedule`,
      );
    }

    const idRow = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, route);
    assertMacrocycleWritable(program, idRow);

    // getMacrocycleDashboard throws ProgramNotFoundError when the program has no
    // macrocycle. Its macrocycleNum is the *active* macrocycle, and the entire read model (GET
    // workout, macrocycle dashboard, getSkipsForMacrocycle) reads only that macrocycle — a skip
    // written for any other macrocycleNum is dead data the client can never see.
    const dashboard = await macrocycleDashboard.getMacrocycleDashboard(program);
    if (macrocycleNum !== dashboard.macrocycleNum) {
      throw new BadRequestException(
        `macrocycleNum ${macrocycleNum} is not the active macrocycle (${dashboard.macrocycleNum})`,
      );
    }
  }
}
