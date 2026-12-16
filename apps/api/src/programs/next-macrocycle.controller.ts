import { Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import type { NextMacrocycleResponse, StartNextMacrocycleResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { toStartedMacrocycleResponse } from './mappers';
import { NextMacrocycleQueryDto, StartNextMacrocycleDto } from './next-macrocycle.dto';
import { NextMacrocycleService } from './next-macrocycle.service';

/**
 * The next macrocycle on any program (#2316): what it would start from, and starting it. The
 * next-macrocycle form reads the first before the lifter presses Start, and sends the second.
 */
@Controller('macrocycles/next')
export class NextMacrocycleController {
  constructor(
    private readonly nextMacrocycle: NextMacrocycleService,
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  /** Writes nothing. */
  @Get()
  async preview(
    @Query() query: NextMacrocycleQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<NextMacrocycleResponse> {
    const repos = await this.factory.forUser(user);
    return this.nextMacrocycle.preview(repos, query.program, query.from);
  }

  @Post()
  async start(
    @Body() dto: StartNextMacrocycleDto,
    @CurrentUser() user: AuthUser,
  ): Promise<StartNextMacrocycleResponse> {
    const repos = await this.factory.forUser(user);
    const { activeProgram, endedStatus, ...started } = await this.nextMacrocycle.start(repos, dto);
    return { activeProgram, dashboard: toStartedMacrocycleResponse(started), endedStatus };
  }
}
