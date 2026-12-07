import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { LIFT_NAMES, LiftOverrideResponse, MACROCYCLE_ID_HEADER } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { nextAddOccurrence, nextReplaceOccurrence } from '@lifting-logbook/core';
import { toLiftOverrideResponse, isValidWorkoutNum } from './mappers';
import { workoutDayRows } from './workout-day.util';
import { LiftOverrideDto } from './lift-override.dto';
import { assertMacrocycleWritable, checkMacrocycleId } from './macrocycle-history.util';

@Controller('programs/:program')
export class ManageLiftsController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  @Get('lifts')
  async getLifts(@CurrentUser() user: AuthUser): Promise<string[]> {
    // Merge the user's custom lift names with the built-in catalog so they are
    // selectable everywhere lifts are picked. Downstream consumers (training
    // maxes, lift records, workout generation) already accept arbitrary lift
    // strings, so no further wiring is needed. Deduped so a custom lift named
    // after a built-in does not appear twice.
    const { customLift } = await this.factory.forUser(user);
    const customNames = (await customLift.list()).map((c) => c.name);
    return Array.from(new Set([...LIFT_NAMES, ...customNames]));
  }

  @Post('macrocycles/:macrocycleNum/workouts/:workoutNum/lift-overrides')
  @HttpCode(HttpStatus.CREATED)
  async upsertOverride(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @Body() dto: LiftOverrideDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<LiftOverrideResponse> {
    const macrocycleNum = Number.parseInt(macrocycleNumParam, 10);
    const workoutNum = Number.parseInt(workoutNumParam, 10);

    if (!Number.isInteger(macrocycleNum) || macrocycleNum < 1) {
      throw new BadRequestException('macrocycleNum must be a positive integer');
    }
    if (!isValidWorkoutNum(workoutNum)) {
      throw new BadRequestException('workoutNum must be a positive integer');
    }
    if (dto.action === 'replace' && !dto.replacedBy) {
      throw new BadRequestException("replacedBy is required when action is 'replace'");
    }

    const repos = await this.factory.forUser(user);
    const { macrocycleDashboard, workoutLiftOverride, liftingProgramSpec } = repos;

    const spec = await liftingProgramSpec.getProgramSpec(program);
    if (spec.length === 0) {
      throw new NotFoundException(`Program '${program}' not found`);
    }

    await macrocycleDashboard.getMacrocycleDashboard(program);
    const idRow = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'POST lift-overrides');
    assertMacrocycleWritable(program, idRow);

    // An add always lists the lift once more, even one the workout already lists: it stands for
    // the next occurrence, so it doesn't overwrite an earlier add (#1109). A replace or remove
    // acts on the occurrence the client names (#1637); a Combine or Keep answer is for the lift.
    // The occurrence a swapped slot becomes is chosen here and stored, not left to replay.
    let occurrence = dto.action === 'replace' || dto.action === 'remove' ? (dto.occurrence ?? 0) : 0;
    let replacedByOccurrence: number | undefined;
    if (dto.action === 'add' || dto.action === 'replace') {
      const dayLifts = workoutDayRows(program, workoutNum, spec).dayRows.map((r) => r.lift);
      const overrides = await workoutLiftOverride.getOverrides(program, macrocycleNum, workoutNum);
      if (dto.action === 'add') occurrence = nextAddOccurrence(dayLifts, overrides, dto.lift);
      else if (dto.replacedBy) {
        replacedByOccurrence = nextReplaceOccurrence(dayLifts, overrides, { lift: dto.lift, occurrence }, dto.replacedBy);
      }
    }
    const override = {
      lift: dto.lift,
      action: dto.action,
      ...(dto.replacedBy !== undefined && { replacedBy: dto.replacedBy }),
      ...(occurrence > 0 && { occurrence }),
      ...(replacedByOccurrence !== undefined && { replacedByOccurrence }),
    };
    await workoutLiftOverride.upsertOverride(program, macrocycleNum, workoutNum, override);
    return toLiftOverrideResponse(override);
  }

  @Delete('macrocycles/:macrocycleNum/workouts/:workoutNum/lift-overrides/:lift')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteOverride(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @Param('lift') lift: string,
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
    const idRow = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'DELETE lift-overrides');
    assertMacrocycleWritable(program, idRow);
    await repos.workoutLiftOverride.deleteOverride(program, macrocycleNum, workoutNum, decodeURIComponent(lift));
  }
}
