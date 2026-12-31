import type { SkipReason } from '@lifting-logbook/types';

/** Why a workout was skipped: the note and the reason from the fixed list (#3339), each null when not given. */
export interface WorkoutSkip {
  reason: string | null;
  reasonCode: SkipReason | null;
}

/** One skipped workout of any of the user's macrocycles, for counting reasons across programs (#3339). */
export interface SkippedWorkout {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  reasonCode: SkipReason | null;
}

export interface IWorkoutSkipOverrideRepository {
  getSkipsForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>>;
  /** Every skipped workout in a macrocycle, keyed by `workoutNum`, with its note and reason. */
  getSkipReasonsForMacrocycle(program: string, macrocycleNum: number): Promise<Map<number, WorkoutSkip>>;
  /** Every skipped workout the user has, in every program and macrocycle (#3339). */
  listAllSkips(): Promise<SkippedWorkout[]>;
  skipWorkout(program: string, macrocycleNum: number, workoutNum: number, reason?: string, reasonCode?: SkipReason): Promise<void>;
  unskipWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void>;
  /** Unskips each of `workoutNums` in one write; a workout that isn't skipped is left as it is. */
  unskipWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void>;
}
