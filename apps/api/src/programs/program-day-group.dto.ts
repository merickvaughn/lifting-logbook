import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { MAX_LIFT_OCCURRENCE, savedGroupLiftsProblem } from '@lifting-logbook/core';
import { CreateProgramDayGroupRequest, ProgramDayGroupLiftRequest } from '@lifting-logbook/types';
import { trimString } from '../lifts/create-lift-modification.dto';

/** The member lifts' names, for the core check, whatever the body holds. */
const liftsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((member: unknown) =>
        typeof member === 'object' && member !== null && 'lift' in member ? String(member.lift) : '',
      )
    : [];

/**
 * A program-day group's members (#1743), held to a saved group's rule by the same core check: 2 to
 * 10, and no lift twice, so two occurrences of one lift can't be paired with each other. Whether
 * each names a lift is checked in the controller, against the custom lifts, which checks the lifts
 * again as stored.
 */
@ValidatorConstraint({ name: 'isProgramDayGroupLifts', async: false })
export class IsProgramDayGroupLifts implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return Array.isArray(value) && savedGroupLiftsProblem(liftsOf(value)) === undefined;
  }
  defaultMessage(args: ValidationArguments): string {
    return (Array.isArray(args.value) && savedGroupLiftsProblem(liftsOf(args.value))) || `${args.property} must be a list of lifts`;
  }
}

/** One member: a lift, and which occurrence of it on the day, bounded as a lift override's is. */
export class ProgramDayGroupLiftDto implements ProgramDayGroupLiftRequest {
  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lift!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_LIFT_OCCURRENCE)
  occurrence?: number;
}

export class CreateProgramDayGroupDto implements CreateProgramDayGroupRequest {
  /** The program day's offset in its week; the controller checks the program has a day there. */
  @IsInt()
  @Min(0)
  offset!: number;

  @IsArray()
  @Validate(IsProgramDayGroupLifts)
  @ValidateNested({ each: true })
  @Type(() => ProgramDayGroupLiftDto)
  lifts!: ProgramDayGroupLiftDto[];
}
