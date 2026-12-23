import { BadRequestException, Body, Controller, Headers, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import type {
  ChangeMacrocycleLengthResponse,
  MacrocycleDashboardResponse,
  RecalculateMaxesResponse,
  RedateMacrocycleResponse,
} from '@lifting-logbook/types';
import {
  MACROCYCLE_ID_HEADER,
} from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { toStartedMacrocycleResponse, toTrainingMaxResponse } from './mappers';
import { ParseProgramPipe } from './program.pipe';
import { InitializeMacrocycleDto } from './initialize-macrocycle.dto';
import { StartNewMacrocycleDto } from './start-new-macrocycle.dto';
import { RedateMacrocycleDto } from './redate-macrocycle.dto';
import { MacrocycleGenerationService } from './macrocycle-generation.service';
import { ChangeMacrocycleLengthDto } from './change-macrocycle-length.dto';
import { MacrocycleLengthService } from './macrocycle-length.service';

@Controller('programs/:program')
export class MacrocycleGenerationController {
  constructor(
    private readonly macrocycleGenerationService: MacrocycleGenerationService,
    private readonly macrocycleLengthService: MacrocycleLengthService,
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  // NOTE: 'macrocycles/initialize' must be declared before 'macrocycles' so NestJS matches
  // the literal path segment "initialize" before the advance-macrocycle handler.
  @Post('macrocycles/initialize')
  async initializeFirstMacrocycle(
    @Param('program', ParseProgramPipe) program: string,
    @Body() dto: InitializeMacrocycleDto,
    @CurrentUser() user: AuthUser,
  ): Promise<MacrocycleDashboardResponse> {
    const repos = await this.factory.forUser(user);
    return toStartedMacrocycleResponse(
      await this.macrocycleGenerationService.initializeFirstMacrocycle(repos, program, dto),
    );
  }

  @Post('macrocycles')
  async startNewMacrocycle(
    @Param('program', ParseProgramPipe) program: string,
    @Body() dto: StartNewMacrocycleDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<MacrocycleDashboardResponse> {
    const repos = await this.factory.forUser(user);
    return toStartedMacrocycleResponse(
      await this.macrocycleGenerationService.startNewMacrocycle(repos, program, dto, macrocycleId),
    );
  }

  /**
   * Re-dates the current macrocycle by the saved schedule, or takes it out of schedule mode when
   * none is saved (#1032). The schedule page calls it after saving, so it writes to whichever
   * macrocycle is current and takes no macrocycle id. With no current macrocycle it is a 200 with
   * `macrocycleNum: null`, so a 404 always means something went wrong.
   */
  @Post('macrocycles/current/redate')
  @HttpCode(HttpStatus.OK)
  async redateCurrentMacrocycle(
    @Param('program', ParseProgramPipe) program: string,
    @Body() dto: RedateMacrocycleDto,
    @CurrentUser() user: AuthUser,
  ): Promise<RedateMacrocycleResponse> {
    const repos = await this.factory.forUser(user);
    return this.macrocycleGenerationService.redateCurrentMacrocycle(repos, program, new Date(dto.today));
  }

  /**
   * Changes the current macrocycle's length (#2726), or with `dryRun` says what the change would
   * do. A macrocycle that isn't the current one is a 409 `macrocycle-not-current`; a shortening
   * past logged workouts without `loggedPastEnd` is a 400 `logged-past-end`.
   */
  @Post('macrocycles/:macrocycleNum/length')
  @HttpCode(HttpStatus.OK)
  async changeMacrocycleLength(
    @Param('program', ParseProgramPipe) program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Body() dto: ChangeMacrocycleLengthDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ChangeMacrocycleLengthResponse> {
    const macrocycleNum = Number.parseInt(macrocycleNumParam, 10);
    if (!Number.isInteger(macrocycleNum) || macrocycleNum < 1 || String(macrocycleNum) !== macrocycleNumParam) {
      throw new BadRequestException('macrocycleNum must be a positive integer');
    }
    const repos = await this.factory.forUser(user);
    return this.macrocycleLengthService.changeLength(repos, program, macrocycleNum, {
      lengthWeeks: dto.lengthWeeks,
      ...(dto.schedule && { schedule: dto.schedule }),
      ...(dto.loggedPastEnd && { loggedPastEnd: dto.loggedPastEnd }),
      today: new Date(dto.today),
      ...(dto.dryRun !== undefined && { dryRun: dto.dryRun }),
      ...(dto.expectedLoggedPastEnd && { expectedLoggedPastEnd: dto.expectedLoggedPastEnd }),
    });
  }

  @Post('training-maxes/recalculate')
  @HttpCode(HttpStatus.OK)
  async recalculateMaxes(
    @Param('program', ParseProgramPipe) program: string,
    @CurrentUser() user: AuthUser,
  ): Promise<RecalculateMaxesResponse> {
    const repos = await this.factory.forUser(user);
    const { maxes, flagged, skipped } = await this.macrocycleGenerationService.recalculateMaxes(repos, program);
    return { maxes: maxes.map(toTrainingMaxResponse), flagged, skipped };
  }
}
