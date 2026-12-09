import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { MEASUREMENT_KINDS, MEASUREMENT_SIDES } from '@lifting-logbook/core';
import type { BodyMeasurementSide, BodyMeasurementUnit, BodyMeasurementValue, RecordBodyMeasurementsRequest } from '@lifting-logbook/types';

/** Every kind once, and each limb's left and right: the most one date can hold. */
export const MAX_MEASUREMENTS_PER_DATE = MEASUREMENT_KINDS.reduce((n, kind) => n + (kind.limb ? 2 : 1), 0);

/**
 * The shape of one value. Whether the kind exists, the side and unit fit it and the value is in its
 * bounds is the catalog's to say: the controller checks that with `findMeasurementProblem`.
 */
export class BodyMeasurementValueDto implements BodyMeasurementValue {
  @IsString()
  @MaxLength(64)
  kind!: string;

  @IsOptional()
  @IsIn(MEASUREMENT_SIDES)
  side?: BodyMeasurementSide;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  value!: number;

  @IsString()
  @MaxLength(8)
  unit!: BodyMeasurementUnit;
}

// Implements the shared request contract, which a ValidationPipe can't validate as an interface.
export class RecordMeasurementsDto implements RecordBodyMeasurementsRequest {
  @IsArray()
  @ArrayMaxSize(MAX_MEASUREMENTS_PER_DATE)
  // Rejects primitives, which @ValidateNested alone silently accepts.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BodyMeasurementValueDto)
  values!: BodyMeasurementValueDto[];
}
