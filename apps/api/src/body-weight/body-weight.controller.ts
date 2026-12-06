import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import { parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import { BodyWeightEntry, BodyWeightResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseIsoDateParam, parseWriteDate } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { PutBodyWeightDto } from './put-body-weight.dto';

const toResponse = (entry: BodyWeightEntry): BodyWeightResponse => ({
  date: toIsoDate(entry.date),
  weight: entry.weight,
  unit: entry.unit,
});

/**
 * The lifter's weigh-ins, one per date (#1627). They belong to the lifter, not to a program, so
 * the routes carry no program.
 */
@Controller('body-weight')
export class BodyWeightController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  /** Weigh-ins in date order, limited to `from`..`to` (inclusive) when given. */
  @Get()
  async listBodyWeights(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<BodyWeightResponse[]> {
    const range = {
      ...(from !== undefined && { from: parseIsoDateParam('from', from) }),
      ...(to !== undefined && { to: parseIsoDateParam('to', to) }),
    };
    const { bodyWeight } = await this.factory.forUser(user);
    return (await bodyWeight.listBodyWeights(range)).map(toResponse);
  }

  /** The weigh-in with the latest date. */
  @Get('latest')
  async getLatestBodyWeight(@CurrentUser() user: AuthUser): Promise<BodyWeightResponse> {
    const { bodyWeight } = await this.factory.forUser(user);
    const entry = await bodyWeight.getLatestBodyWeight();
    if (!entry) throw new NotFoundException('No body weight recorded');
    return toResponse(entry);
  }

  /**
   * Records the weigh-in for `date`, replacing any already recorded for it. A date more than a day
   * past the server's would become `latest` for every reader until deleted, so it is refused.
   */
  @Put(':date')
  @HttpCode(HttpStatus.NO_CONTENT)
  async recordBodyWeight(
    @Param('date') dateParam: string,
    @Body() body: PutBodyWeightDto,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    const date = parseWriteDate('date', dateParam);
    const { bodyWeight } = await this.factory.forUser(user);
    await bodyWeight.recordBodyWeight({ date: parseIsoDate(date), weight: body.weight, unit: body.unit });
  }

  @Delete(':date')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteBodyWeight(@Param('date') dateParam: string, @CurrentUser() user: AuthUser): Promise<void> {
    const date = parseIsoDateParam('date', dateParam);
    const { bodyWeight } = await this.factory.forUser(user);
    if (!(await bodyWeight.deleteBodyWeight(date))) {
      throw new NotFoundException(`No body weight recorded for ${date}`);
    }
  }
}
