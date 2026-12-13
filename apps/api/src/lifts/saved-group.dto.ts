import {
  IsArray,
  IsNotEmpty,
  IsString,
  MaxLength,
  Validate,
  ValidateIf,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { savedGroupLiftsProblem } from '@lifting-logbook/core';
import type { CreateSavedGroupRequest, UpdateSavedGroupRequest } from '@lifting-logbook/types';
import { SAVED_GROUP_LIMITS } from '@lifting-logbook/types/values';
import { trimString } from './create-lift-modification.dto';

/** Each lift trimmed, as a complex component's lift is. */
const trimEach = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value) ? value.map((lift) => (typeof lift === 'string' ? lift.trim() : lift)) : value;

/**
 * A saved group's lifts (#1742), checked by the core check the `groups.csv` import and the Settings
 * editor share, so the API refuses what they refuse, with the same message: too few or too many
 * lifts, or one twice. Whether each names a lift is checked in the controller, against the custom
 * lifts, which checks the lifts again as stored.
 */
@ValidatorConstraint({ name: 'isSavedGroupLifts', async: false })
export class IsSavedGroupLifts implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return Array.isArray(value) && savedGroupLiftsProblem(value.map(String)) === undefined;
  }
  defaultMessage(args: ValidationArguments): string {
    const value: unknown = args.value;
    return (Array.isArray(value) && savedGroupLiftsProblem(value.map(String))) || `${args.property} must be a list of lifts`;
  }
}

export class CreateSavedGroupDto implements CreateSavedGroupRequest {
  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SAVED_GROUP_LIMITS.MAX_NAME_LENGTH)
  name!: string;

  @Transform(trimEach, { toClassOnly: true })
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  @Validate(IsSavedGroupLifts)
  lifts!: string[];
}

// @ValidateIf, not @IsOptional(): see UpdateCustomLiftDto's comment on why an explicit `null` must
// not pass.
export class UpdateSavedGroupDto implements UpdateSavedGroupRequest {
  @Transform(trimString, { toClassOnly: true })
  @ValidateIf((o: UpdateSavedGroupDto) => o.name !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(SAVED_GROUP_LIMITS.MAX_NAME_LENGTH)
  name?: string;

  @Transform(trimEach, { toClassOnly: true })
  @ValidateIf((o: UpdateSavedGroupDto) => o.lifts !== undefined)
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  @Validate(IsSavedGroupLifts)
  lifts?: string[];
}
