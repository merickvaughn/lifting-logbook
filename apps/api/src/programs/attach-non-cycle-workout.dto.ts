import { IsInt, Min } from 'class-validator';
import type { AttachNonCycleWorkoutRequest } from '@lifting-logbook/types';

/** The non-cycle workout to move into a workout of the current macrocycle (#2790). */
export class AttachNonCycleWorkoutDto implements AttachNonCycleWorkoutRequest {
  @IsInt()
  @Min(1)
  nonCycleWorkoutNum!: number;
}
