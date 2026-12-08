import { IsInt, IsString, MaxLength, Min, MinLength } from 'class-validator';
import type { MacrocyclePlanRequest } from '@lifting-logbook/types';

export class MacrocyclePlanRequestDto implements MacrocyclePlanRequest {
  @IsString()
  @MinLength(1)
  program!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  goal!: string;

  @IsInt()
  @Min(1)
  macrocycleNum!: number;
}
