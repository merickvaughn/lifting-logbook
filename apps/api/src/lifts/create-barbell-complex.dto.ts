import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  Max,
  IsObject,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { ComplexComponent, ComplexInterval, CreateBarbellComplexRequest } from '@lifting-logbook/types';
import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import { trimString } from './create-lift-modification.dto';

/** One component. Whether `lift` names a lift is checked in the controller, against the custom lifts. */
export class ComplexComponentDto implements ComplexComponent {
  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lift!: string;

  @IsInt()
  @Min(1)
  @Max(COMPLEX_LIMITS.MAX_REPS)
  reps!: number;
}

/** A complex's interval timing (#1556), in whole seconds and rounds. */
export class ComplexIntervalDto implements ComplexInterval {
  @IsInt()
  @Min(1)
  @Max(COMPLEX_LIMITS.MAX_INTERVAL_SECONDS)
  workSeconds!: number;

  @IsInt()
  @Min(1)
  @Max(COMPLEX_LIMITS.MAX_INTERVAL_SECONDS)
  restSeconds!: number;

  @IsInt()
  @Min(1)
  @Max(COMPLEX_LIMITS.MAX_ROUNDS)
  rounds!: number;
}

export class CreateBarbellComplexDto implements CreateBarbellComplexRequest {
  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(COMPLEX_LIMITS.MAX_NAME_LENGTH)
  name!: string;

  @IsArray()
  @ArrayMinSize(COMPLEX_LIMITS.MIN_COMPONENTS)
  @ArrayMaxSize(COMPLEX_LIMITS.MAX_COMPONENTS)
  @ValidateNested({ each: true })
  @Type(() => ComplexComponentDto)
  components!: ComplexComponentDto[];

  /** Absent or `null`: a complex without timing. */
  @ValidateIf((o: CreateBarbellComplexDto) => o.interval !== undefined && o.interval !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => ComplexIntervalDto)
  interval?: ComplexIntervalDto | null;

  /** Absent or `null`: no max of its own (#1571). In lbs, with a lift's max's bounds. */
  @ValidateIf((o: CreateBarbellComplexDto) => o.trainingMax !== undefined && o.trainingMax !== null)
  @IsNumber()
  @IsPositive()
  @Max(COMPLEX_LIMITS.MAX_TRAINING_MAX)
  trainingMax?: number | null;
}
