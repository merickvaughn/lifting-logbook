import { Transform } from 'class-transformer';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { MEDICATION_CLASSES, MEDICATION_NAME_MAX } from '@lifting-logbook/types/values';
import type { MedicationClass, MedicationInput } from '@lifting-logbook/types';

/** Body of `POST /medications` and `PUT /medications/:id`. */
export class MedicationDto implements MedicationInput {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(MEDICATION_NAME_MAX)
  name!: string;

  @IsIn(MEDICATION_CLASSES as readonly string[])
  drugClass!: MedicationClass;
}
