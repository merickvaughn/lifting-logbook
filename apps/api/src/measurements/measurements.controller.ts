import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Logger, NotFoundException, Param, Put, Query } from '@nestjs/common';
import { findMeasurementProblem, getMeasurementKind, MEASUREMENT_SIDES, parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import { BodyMeasurementResponse, BodyMeasurementSide } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseIsoDateParam, parseWriteDate } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { InvalidRequestError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { BodyMeasurementEntry } from '../ports/IBodyMeasurementRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { RecordMeasurementsDto } from './record-measurements.dto';

const toResponse = (entry: BodyMeasurementEntry): BodyMeasurementResponse => ({
  date: toIsoDate(entry.date),
  kind: entry.kind,
  side: entry.side,
  value: entry.value,
  unit: entry.unit,
});

function parseKind(kind: string): string {
  if (!getMeasurementKind(kind)) throw new InvalidRequestError(`kind ${kind} is not a measurement`);
  return kind;
}

/**
 * The lifter's body measurements, weight included, one value per date, kind and side (#1865). They
 * belong to the lifter, not to a program. Logs carry counts and kinds, never the values.
 */
@Controller('measurements')
export class MeasurementsController {
  private readonly logger = new Logger(MeasurementsController.name);

  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /** Values in date order, then kind and side; limited to `from`..`to` (inclusive) and `kind` when given, and
   * leaving out `excludeKind` when given (History reads weigh-ins on their own, #1928). */
  @Get()
  async listMeasurements(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('kind') kind: string | undefined,
    @Query('excludeKind') excludeKind: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<BodyMeasurementResponse[]> {
    const filter = {
      ...(from !== undefined && { from: parseIsoDateParam('from', from) }),
      ...(to !== undefined && { to: parseIsoDateParam('to', to) }),
      ...(kind !== undefined && { kind: parseKind(kind) }),
      ...(excludeKind !== undefined && { excludeKind: parseKind(excludeKind) }),
    };
    const { bodyMeasurement } = await this.factory.forUser(user);
    return (await bodyMeasurement.listMeasurements(filter)).map(toResponse);
  }

  /**
   * Records each value sent for `date`, replacing the one stored for its kind and side; the date's
   * other values are kept. A limb holds one value or a left and right, so a side replaces its
   * `none` value and `none` replaces its sides. All or none are saved.
   */
  @Put(':date')
  @HttpCode(HttpStatus.NO_CONTENT)
  async recordMeasurements(
    @Param('date') dateParam: string,
    @Body() body: RecordMeasurementsDto,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    const date = parseWriteDate('date', dateParam);
    const problem = findMeasurementProblem(body.values);
    if (problem) throw new InvalidRequestError(problem);
    const { bodyMeasurement } = await this.factory.forUser(user);
    await bodyMeasurement.recordMeasurements(
      parseIsoDate(date),
      body.values.map(({ kind, side = 'none', value, unit }) => ({ kind, side, value, unit })),
    );
    const kinds = [...new Set(body.values.map((v) => v.kind))].sort();
    this.logger.log({ count: body.values.length, kinds }, 'Body measurements recorded');
  }

  /** Deletes one value; `side` defaults to `none`. */
  @Delete(':date/:kind')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMeasurement(
    @Param('date') dateParam: string,
    @Param('kind') kindParam: string,
    @Query('side') sideParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    const date = parseIsoDateParam('date', dateParam);
    const kind = parseKind(kindParam);
    const side = (sideParam ?? 'none') as BodyMeasurementSide;
    if (!MEASUREMENT_SIDES.includes(side)) throw new InvalidRequestError(`side must be one of ${MEASUREMENT_SIDES.join(', ')}`);
    const { bodyMeasurement } = await this.factory.forUser(user);
    if (!(await bodyMeasurement.deleteMeasurement(date, kind, side))) {
      throw new NotFoundException(`No ${kind} (${side}) recorded for ${date}`);
    }
    this.logger.log({ count: 1, kinds: [kind] }, 'Body measurement deleted');
  }
}
