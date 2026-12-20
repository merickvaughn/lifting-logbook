import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { NamedLift, savedGroupLiftsProblem } from '@lifting-logbook/core';
import { ProgramDayGroup, ProgramDayGroupLift, ProgramDayGroupResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { complexComponentLift, storedLiftName } from '../lifts/barbell-complex.util';
import { AuthUser } from '../ports/auth';
import { ProgramDayGroupOverlapError, ProgramNotFoundError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { dayGroupOverlap } from './program-day-group.util';
import { CreateProgramDayGroupDto } from './program-day-group.dto';

function toProgramDayGroupResponse(group: ProgramDayGroup, customLifts: readonly NamedLift[]): ProgramDayGroupResponse {
  return {
    id: group.id,
    program: group.program,
    offset: group.offset,
    lifts: group.lifts.map(({ lift, occurrence }) => ({
      lift,
      name: storedLiftName(lift, customLifts),
      ...(occurrence ? { occurrence } : {}),
    })),
    createdAt: group.createdAt.toISOString(),
  };
}

/**
 * The members, each checked to name a catalog or custom lift and stored as a complex component's
 * lift is ({@link complexComponentLift}), then checked as stored by `savedGroupLiftsProblem`: a
 * custom lift given by its name and by its id is one lift.
 */
function checkedLifts(customLifts: readonly NamedLift[], lifts: CreateProgramDayGroupDto['lifts']): ProgramDayGroupLift[] {
  const resolved = lifts.map(({ lift, occurrence }) => {
    const name = lift.trim();
    const as = complexComponentLift(name, customLifts);
    if (as === undefined) throw new BadRequestException(`'${name}' is not a lift`);
    return occurrence ? { lift: as, occurrence } : { lift: as };
  });
  const problem = savedGroupLiftsProblem(
    resolved.map(({ lift }) => lift),
    (lift) => storedLiftName(lift, customLifts),
  );
  if (problem !== undefined) throw new BadRequestException(problem);
  return resolved;
}

/**
 * A lifter's program-day groups (#1743): a superset or circuit for every workout on one day of a
 * program, the day named by its offset in the program week. The workout response applies them
 * (`applyDayGroups`). Made and removed by the logger's **Superset with…** and **Ungroup** (#1744).
 * The reserved non-cycle program is refused by `ReservedProgramGuard`, since its workouts have no
 * program day.
 */
@Controller('programs/:program/day-groups')
export class ProgramDayGroupController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /** Every group of the program, every day, in the order they were made. */
  @Get()
  async list(@Param('program') program: string, @CurrentUser() user: AuthUser): Promise<ProgramDayGroupResponse[]> {
    const { programDayGroup, customLift } = await this.factory.forUser(user);
    // Deleted lifts too, to name a member deleted since (#1293). They match by id, and by a
    // name no catalog lift has, so checks never read this list.
    const [groups, customLifts] = await Promise.all([programDayGroup.list(program), customLift.list({ includeArchived: true })]);
    return groups.map((g) => toProgramDayGroupResponse(g, customLifts));
  }

  /**
   * Refuses an offset the program has no day at (400), and a member another group of the same day
   * already has (409): a lift is in one group on a day. Members aren't checked against the day's
   * rows, which differ by week and change with swaps and adds; the workout response groups the
   * members each workout has.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Param('program') program: string,
    @Body() dto: CreateProgramDayGroupDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ProgramDayGroupResponse> {
    const repos = await this.factory.forUser(user);
    const [spec, allCustomLifts, groups] = await Promise.all([
      repos.liftingProgramSpec.getProgramSpec(program),
      repos.customLift.list({ includeArchived: true }),
      repos.programDayGroup.list(program),
    ]);
    // Checks resolve against live lifts; the reply names a member deleted since too (#1293).
    const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
    if (spec.length === 0) throw new ProgramNotFoundError(program);
    if (!spec.some((row) => row.offset === dto.offset)) {
      throw new BadRequestException(`Program '${program}' has no day at offset ${dto.offset}`);
    }
    const lifts = checkedLifts(customLifts, dto.lifts);
    const overlap = dayGroupOverlap(groups, dto.offset, lifts, customLifts);
    if (overlap) throw new ProgramDayGroupOverlapError(storedLiftName(overlap.lift, customLifts));
    const created = await repos.programDayGroup.create({ program, offset: dto.offset, lifts });
    return toProgramDayGroupResponse(created, allCustomLifts);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('program') program: string, @Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { programDayGroup } = await this.factory.forUser(user);
    await programDayGroup.delete(program, id);
  }
}
