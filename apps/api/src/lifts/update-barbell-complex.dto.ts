import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  Max,
  IsObject,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { UpdateBarbellComplexRequest } from '@lifting-logbook/types';
import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import { ComplexComponentDto, ComplexIntervalDto } from './create-barbell-complex.dto';
import { trimString } from './create-lift-modification.dto';

// @ValidateIf, not @IsOptional(): see UpdateCustomLiftDto's comment on why an explicit `null` must
// not pass.
export class UpdateBarbellComplexDto implements UpdateBarbellComplexRequest {
  @Transform(trimString, { toClassOnly: true })
  @ValidateIf((o: UpdateBarbellComplexDto) => o.name !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(COMPLEX_LIMITS.MAX_NAME_LENGTH)
  name?: string;

  @ValidateIf((o: UpdateBarbellComplexDto) => o.components !== undefined)
  @IsArray()
  @ArrayMinSize(COMPLEX_LIMITS.MIN_COMPONENTS)
  @ArrayMaxSize(COMPLEX_LIMITS.MAX_COMPONENTS)
  @ValidateNested({ each: true })
  @Type(() => ComplexComponentDto)
  components?: ComplexComponentDto[];

  /** Absent keeps the stored timing; `null` clears it (#1556). */
  @ValidateIf((o: UpdateBarbellComplexDto) => o.interval !== undefined && o.interval !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => ComplexIntervalDto)
  interval?: ComplexIntervalDto | null;

  /** Absent keeps the complex's own training max; `null` clears it (#1571). */
  @ValidateIf((o: UpdateBarbellComplexDto) => o.trainingMax !== undefined && o.trainingMax !== null)
  @IsNumber()
  @IsPositive()
  @Max(COMPLEX_LIMITS.MAX_TRAINING_MAX)
  trainingMax?: number | null;
}
