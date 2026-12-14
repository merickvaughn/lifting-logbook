import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Logger, NotFoundException, Param, Put, Query } from '@nestjs/common';
import {
  BODY_FAT_KIND,
  BODY_FAT_SOURCE_KINDS,
  bodyFatHistory,
  bodyFatMethodOf,
  bodyFatReadings,
  findMeasurementProblem,
  getMeasurementKind,
  isCalculatedBodyFatMethod,
  MEASUREMENT_SIDES,
  parseIsoDate,
  toIsoDate,
} from '@lifting-logbook/core';
import { BodyFatHistoryResponse, BodyFatMethod, BodyMeasurementResponse, BodyMeasurementSide } from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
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
  ...(entry.method !== undefined && { method: entry.method }),
});

function parseMethod(method: string): BodyFatMethod {
  const known = BODY_FAT_METHODS.find((m) => m === method);
  if (!known) throw new InvalidRequestError(`method must be one of ${BODY_FAT_METHODS.join(', ')}`);
  return known;
}

function parseKind(kind: string): string {
  if (!getMeasurementKind(kind)) throw new InvalidRequestError(`kind ${kind} is not a measurement`);
  return kind;
}

/**
 * The lifter's body measurements, weight included, one value per date, kind and side, and for body
 * fat per method (#1865, #2071). They belong to the lifter, not to a program. Logs carry counts and
 * kinds, never the values or the body-fat formula.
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
   * One method's body-fat history (#2071): recorded readings, and when the body-fat formula is set,
   * the US Navy and Relative Fat Mass values calculated from each date's tape measurements, and with
   * the lifter's age too, Jackson-Pollock seven-site from each date's skinfolds (#2275). Without
   * `method`, the newest reading's method. Calculated values are never stored.
   */
  @Get('body-fat')
  async bodyFatHistory(
    @Query('method') methodParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<BodyFatHistoryResponse> {
    const requested = methodParam === undefined ? undefined : parseMethod(methodParam);
    const { bodyMeasurement, userSettings } = await this.factory.forUser(user);
    const [values, settings, physique] = await Promise.all([
      bodyMeasurement.listMeasurements({ kinds: BODY_FAT_SOURCE_KINDS }),
      userSettings.getSettings(),
      userSettings.getPhysique(),
    ]);
    const formula = settings.bodyFatFormula;
    const readings = bodyFatReadings(
      values.map((v) => ({ ...v, date: toIsoDate(v.date) })),
      formula,
      physique.age,
    );
    const history = bodyFatHistory(readings, requested);
    this.logger.log({ count: history.readings.length, methods: history.methods.length }, 'Body-fat history read');
    return { formula, ...history };
  }

  /**
   * Records each value sent for `date`, replacing the one stored for its kind and side; the date's
   * other values are kept. A limb holds one value or a left and right, so a side replaces its
   * `none` value and `none` replaces its sides. A body-fat value replaces only the one of its own
   * method, `not_recorded` when none is sent. All or none are saved.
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
      body.values.map((v) => {
        const method = bodyFatMethodOf(v);
        return { kind: v.kind, side: v.side ?? 'none', value: v.value, unit: v.unit, ...(method !== undefined && { method }) };
      }),
    );
    const kinds = [...new Set(body.values.map((v) => v.kind))].sort();
    this.logger.log({ count: body.values.length, kinds }, 'Body measurements recorded');
  }

  /**
   * Deletes one value; `side` defaults to `none`. For body fat, `method` names which reading and
   * defaults to `not_recorded`; any other kind refuses a method, as does a calculated method.
   */
  @Delete(':date/:kind')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMeasurement(
    @Param('date') dateParam: string,
    @Param('kind') kindParam: string,
    @Query('side') sideParam: string | undefined,
    @Query('method') methodParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    const date = parseIsoDateParam('date', dateParam);
    const kind = parseKind(kindParam);
    const side = (sideParam ?? 'none') as BodyMeasurementSide;
    if (!MEASUREMENT_SIDES.includes(side)) throw new InvalidRequestError(`side must be one of ${MEASUREMENT_SIDES.join(', ')}`);
    if (methodParam !== undefined && kind !== BODY_FAT_KIND) throw new InvalidRequestError(`${kind} has no method`);
    const method = kind === BODY_FAT_KIND ? (methodParam === undefined ? 'not_recorded' : parseMethod(methodParam)) : undefined;
    if (method !== undefined && isCalculatedBodyFatMethod(method)) {
      throw new InvalidRequestError(`${method} is calculated from tape measurements, not recorded`);
    }
    const { bodyMeasurement } = await this.factory.forUser(user);
    if (!(await bodyMeasurement.deleteMeasurement(date, kind, side, method))) {
      throw new NotFoundException(`No ${kind} (${side}) recorded for ${date}`);
    }
    this.logger.log({ count: 1, kinds: [kind] }, 'Body measurement deleted');
  }
}
