import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { SetStyle, UpdateLiftRecordRequest } from '@lifting-logbook/types';
import { SET_STRUCTURE_LIMITS, SET_STYLES } from '@lifting-logbook/types/values';
import { SetStageDto } from './create-lift-record.dto';
import { ModificationAmountsConstraint } from './modification-amounts.validator';
import { MAX_NOTES_LENGTH, MAX_REPS, MAX_SET_MODIFICATIONS, MAX_WEIGHT } from './lift-record.limits';

// `implements` is only weakly protective here: every member of
// UpdateLiftRecordRequest is already optional, so an *empty* class would also satisfy
// it — it catches a member being retyped, not one being added. Kept for the retyping
// guarantee; there is no compile-time signal if the interface ever grows a new field.
export class UpdateLiftRecordDto implements UpdateLiftRecordRequest {
  // `@ValidateIf` here, not `@IsOptional()`: `@IsOptional()` skips validation when a
  // value is `null` *or* `undefined`, but only `undefined` (the key genuinely absent)
  // is a legitimate "leave this field unchanged" signal for a PATCH — these columns
  // are non-nullable (weight Float / reps Int / notes String @default("")). Verified
  // that `@IsOptional()` let `{ weight: null }` through with zero validation errors,
  // and the Prisma repository's `updates.weight !== undefined && { weight: ... }`
  // spread (apps/api/src/adapters/prisma/lift-record.repository.ts) then forwards the
  // literal `null` into the update, which Prisma rejects as a
  // PrismaClientValidationError — not a PrismaClientKnownRequestError, so it isn't
  // caught by the existing P2025 handler and escapes as an unhandled 500. The
  // in-memory adapter's `updates.weight ?? current.weight` silently coerces `null`
  // away instead, so its e2e suite can't reproduce this — only the DB-backed suite
  // can (issue #893 review round 3).
  @ValidateIf((o: UpdateLiftRecordDto) => o.weight !== undefined)
  @IsNumber()
  @Min(0)
  @Max(MAX_WEIGHT)
  weight?: number;

  @ValidateIf((o: UpdateLiftRecordDto) => o.reps !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_REPS)
  reps?: number;

  @ValidateIf((o: UpdateLiftRecordDto) => o.notes !== undefined)
  @IsString()
  @MaxLength(MAX_NOTES_LENGTH)
  notes?: string;

  // Replaces the set's list; an empty array clears it. See CreateLiftRecordDto.modifications.
  @ValidateIf((o: UpdateLiftRecordDto) => o.modifications !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SET_MODIFICATIONS)
  @ArrayUnique()
  @IsString({ each: true })
  modifications?: string[];

  // Replaces the set's amounts; `{}` clears them. See CreateLiftRecordDto.modificationAmounts.
  @ValidateIf((o: UpdateLiftRecordDto) => o.modificationAmounts !== undefined)
  @Validate(ModificationAmountsConstraint)
  modificationAmounts?: Record<string, number>;

  // Finish workout holds a lift's sets once the lifter has decided its max (#1578, #1580).
  @ValidateIf((o: UpdateLiftRecordDto) => o.holdsMax !== undefined)
  @IsBoolean()
  holdsMax?: boolean;

  // A set's group and stages (#1738). Unlike the fields above, these columns are nullable, so
  // `null` is a value: it takes the set out of its group, or makes it a set of one stage (send
  // `setStyle` and `stages` both null). Checked against the set by core's `setStructureProblem` in
  // LiftRecordsController.updateLiftRecord.
  @ValidateIf((o: UpdateLiftRecordDto) => o.setGroup != null)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(SET_STRUCTURE_LIMITS.MAX_GROUP_LENGTH)
  setGroup?: string | null;

  @ValidateIf((o: UpdateLiftRecordDto) => o.setStyle != null)
  @IsIn(SET_STYLES)
  setStyle?: SetStyle | null;

  @ValidateIf((o: UpdateLiftRecordDto) => o.stages != null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SET_STRUCTURE_LIMITS.MAX_STAGES)
  @ValidateNested({ each: true })
  @Type(() => SetStageDto)
  stages?: SetStageDto[] | null;
}
