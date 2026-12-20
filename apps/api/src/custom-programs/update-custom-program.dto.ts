import { ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CUSTOM_PROGRAM_LENGTH_MAX, CUSTOM_PROGRAM_LENGTH_MIN } from '@lifting-logbook/types/values';
import type { UpdateCustomProgramRequest } from '@lifting-logbook/types';
import { CustomProgramSpecRowDto } from './create-custom-program.dto';

export class UpdateCustomProgramDto implements UpdateCustomProgramRequest {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() description?: string;
  // How many weeks a macrocycle runs (#1552). Left out keeps the stored length; null clears it.
  @IsOptional() @IsInt() @Min(CUSTOM_PROGRAM_LENGTH_MIN) @Max(CUSTOM_PROGRAM_LENGTH_MAX)
  lengthWeeks?: number | null;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CustomProgramSpecRowDto)
  specs?: CustomProgramSpecRowDto[];
}
