import { IsBoolean, IsIn, IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import type {
  LiftModificationMaxMode,
  UpdateLiftModificationRequest,
} from '@lifting-logbook/types';
import {
  LIFT_MODIFICATION_MAX_MODES,
} from '@lifting-logbook/types/values';
import {
  MAX_MODIFICATION_AMOUNT,
  MAX_MODIFICATION_DESCRIPTION_LENGTH,
  MAX_MODIFICATION_NAME_LENGTH,
  trimString,
} from './create-lift-modification.dto';

// @ValidateIf, not @IsOptional(): see UpdateCustomLiftDto's comment on why an explicit `null` must
// not pass.
export class UpdateLiftModificationDto implements UpdateLiftModificationRequest {
  @Transform(trimString, { toClassOnly: true })
  @ValidateIf((o: UpdateLiftModificationDto) => o.name !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_MODIFICATION_NAME_LENGTH)
  name?: string;

  @ValidateIf((o: UpdateLiftModificationDto) => o.description !== undefined)
  @IsString()
  @MaxLength(MAX_MODIFICATION_DESCRIPTION_LENGTH)
  description?: string;

  @ValidateIf((o: UpdateLiftModificationDto) => o.maxMode !== undefined)
  @IsIn(LIFT_MODIFICATION_MAX_MODES)
  maxMode?: LiftModificationMaxMode;

  @ValidateIf((o: UpdateLiftModificationDto) => o.takesAmount !== undefined)
  @IsBoolean()
  takesAmount?: boolean;

  // `null` clears the default, so it is allowed here and not on create.
  @ValidateIf((o: UpdateLiftModificationDto) => o.defaultAmount !== undefined && o.defaultAmount !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MAX_MODIFICATION_AMOUNT)
  defaultAmount?: number | null;
}
