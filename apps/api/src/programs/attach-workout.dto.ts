import { IsInt, IsString, IsNotEmpty, Min } from 'class-validator';
import type { AttachWorkoutRequest } from '@lifting-logbook/types';

/** The logged workout to move into a workout of the current macrocycle (#2790). */
export class AttachWorkoutDto implements AttachWorkoutRequest {
  @IsString()
  @IsNotEmpty()
  sourceMacrocycleId!: string;

  @IsInt()
  @Min(1)
  sourceWorkoutNum!: number;
}
