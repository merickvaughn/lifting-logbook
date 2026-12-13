import { IsBoolean, IsIn, IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import type {
  CreateLiftModificationRequest,
  LiftModificationMaxMode,
} from '@lifting-logbook/types';
import {
  LIFT_MODIFICATION_MAX_MODES,
} from '@lifting-logbook/types/values';

/** Bounds shared with UpdateLiftModificationDto, which reaches the same columns. */
export const MAX_MODIFICATION_NAME_LENGTH = 100;
/** The most a modification's default amount can be: the same bound a set's weight has. */
export const MAX_MODIFICATION_AMOUNT = 10000;
export const MAX_MODIFICATION_DESCRIPTION_LENGTH = 500;

export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

// @ValidateIf, not @IsOptional(), on the optional fields: see UpdateCustomLiftDto's comment on why
// an explicit `null` must not pass.
export class CreateLiftModificationDto implements CreateLiftModificationRequest {
  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lift!: string;

  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_MODIFICATION_NAME_LENGTH)
  name!: string;

  @ValidateIf((o: CreateLiftModificationDto) => o.description !== undefined)
  @IsString()
  @MaxLength(MAX_MODIFICATION_DESCRIPTION_LENGTH)
  description?: string;

  @ValidateIf((o: CreateLiftModificationDto) => o.maxMode !== undefined)
  @IsIn(LIFT_MODIFICATION_MAX_MODES)
  maxMode?: LiftModificationMaxMode;

  @ValidateIf((o: CreateLiftModificationDto) => o.takesAmount !== undefined)
  @IsBoolean()
  takesAmount?: boolean;

  // Only a modification that takes an amount has a default (#2156); the controller checks that.
  @ValidateIf((o: CreateLiftModificationDto) => o.defaultAmount !== undefined)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MAX_MODIFICATION_AMOUNT)
  defaultAmount?: number;
}
