import { IsDateString, IsInt, IsOptional, Min } from 'class-validator';
import type { StartNewMacrocycleRequest } from '@lifting-logbook/types';

export class StartNewMacrocycleDto implements StartNewMacrocycleRequest {
  /** Use records from this macrocycle number instead of the current macrocycle. */
  @IsOptional()
  @IsInt()
  @Min(1)
  fromMacrocycleNum?: number;

  /** ISO date string (YYYY-MM-DD) to pin the new macrocycle's start date explicitly. */
  @IsOptional()
  @IsDateString()
  macrocycleDate?: string;

  /** The macrocycle the caller believes is current; a mismatch is a 409 that writes nothing. */
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedMacrocycleNum?: number;
}
