import { IsInt, IsNotEmpty, IsString, MaxLength, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import type { CreateProposedAdditionRequest, UpdateProposedAdditionRequest } from '@lifting-logbook/types';
import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';
import { trimString } from '../lifts/create-lift-modification.dto';

/** Validated only when given and not null: here `null` is a value, clearing the field. */
const given = (field: 'lift' | 'programId' | 'day' | 'note') => (o: Record<string, unknown>) =>
  o[field] !== undefined && o[field] !== null;

/** Whether each named lift exists is checked in the controller, against the custom lifts. */
export class CreateProposedAdditionDto implements CreateProposedAdditionRequest {
  @Transform(trimString, { toClassOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PROPOSED_ADDITION_LIMITS.MAX_LIFT_LENGTH)
  lift!: string;

  @ValidateIf(given('programId'))
  @IsString()
  @IsNotEmpty()
  programId?: string | null;

  @ValidateIf(given('day'))
  @IsInt()
  @Min(1)
  day?: number | null;

  @Transform(trimString, { toClassOnly: true })
  @ValidateIf(given('note'))
  @IsString()
  @MaxLength(PROPOSED_ADDITION_LIMITS.MAX_NOTE_LENGTH)
  note?: string | null;
}

export class UpdateProposedAdditionDto implements UpdateProposedAdditionRequest {
  // A lift can't be cleared, so `null` is refused like any other non-string.
  @Transform(trimString, { toClassOnly: true })
  @ValidateIf((o: UpdateProposedAdditionDto) => o.lift !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(PROPOSED_ADDITION_LIMITS.MAX_LIFT_LENGTH)
  lift?: string;

  @ValidateIf(given('programId'))
  @IsString()
  @IsNotEmpty()
  programId?: string | null;

  @ValidateIf(given('day'))
  @IsInt()
  @Min(1)
  day?: number | null;

  @Transform(trimString, { toClassOnly: true })
  @ValidateIf(given('note'))
  @IsString()
  @MaxLength(PROPOSED_ADDITION_LIMITS.MAX_NOTE_LENGTH)
  note?: string | null;
}
