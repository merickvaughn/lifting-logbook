import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  findMeasurementProblem,
  findWeighInsInNotes,
  getBodyweightComponentLifts,
  LIFT_CATALOG,
  parseIsoDate,
  toIsoDate,
} from '@lifting-logbook/core';
import type {
  BodyWeightEntry,
  BodyWeightNoteCandidate,
  BodyWeightResponse,
} from '@lifting-logbook/types';
import {
  DEFAULT_WEIGHT_UNIT,
} from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseIsoDateParam, parseWriteDate } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { InvalidRequestError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { PutBodyWeightDto } from './put-body-weight.dto';
import { RecordBodyWeightsDto } from './record-body-weights.dto';

/**
 * A weigh-in is the measurement of kind weight, so it takes the catalog's bounds, the ones
 * `PUT /measurements/:date` applies (#1865): what one route stores, the other can save back.
 */
function checkWeighIn(name: string, weight: number, unit: BodyWeightEntry['unit']): void {
  const problem = findMeasurementProblem([{ kind: 'weight', value: weight, unit }]);
  if (problem) throw new InvalidRequestError(`${name}: ${problem.replace(/^values\[0\]: /, '')}`);
}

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

  /**
   * The weigh-ins the notes on the lifter's bodyweight-lift sets record, read in the preferred
   * unit (#1630). It saves nothing: the lifter picks which to keep, then `POST /body-weight/batch`.
   */
  @Get('note-candidates')
  async findNoteCandidates(@CurrentUser() user: AuthUser): Promise<BodyWeightNoteCandidate[]> {
    const { bodyWeight, customLift, liftRecord, userSettings } = await this.factory.forUser(user);
    const [settings, customLifts, recorded] = await Promise.all([
      userSettings.getSettings(),
      customLift.list(),
      bodyWeight.listBodyWeights(),
    ]);
    const lifts = [
      ...getBodyweightComponentLifts(LIFT_CATALOG).map((lift) => lift.id),
      ...customLifts.filter((lift) => lift.isBodyweightComponent).flatMap((lift) => [lift.name, lift.id]),
    ];
    return findWeighInsInNotes(await liftRecord.getNotedSets(lifts), {
      unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
      customLifts,
      recorded: recorded.map(toResponse),
    });
  }

  /**
   * Records several weigh-ins in one request, each replacing any already recorded for its date
   * (#1630): what the note scan's Save sends. All or none are saved.
   */
  @Post('batch')
  @HttpCode(HttpStatus.NO_CONTENT)
  async recordBodyWeights(@Body() body: RecordBodyWeightsDto, @CurrentUser() user: AuthUser): Promise<void> {
    const seen = new Set<string>();
    const entries = body.entries.map((entry, i) => {
      const date = parseWriteDate(`entries[${i}].date`, entry.date);
      if (seen.has(date)) throw new BadRequestException(`entries has ${date} more than once`);
      checkWeighIn(`entries[${i}]`, entry.weight, entry.unit);
      seen.add(date);
      return { date: parseIsoDate(date), weight: entry.weight, unit: entry.unit };
    });
    const { bodyWeight } = await this.factory.forUser(user);
    await bodyWeight.recordBodyWeights(entries);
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
    checkWeighIn('weight', body.weight, body.unit);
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
