export interface IWorkoutSkipOverrideRepository {
  getSkipsForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>>;
  /** Every skipped workout in a macrocycle, keyed by `workoutNum`, with its reason, else null. */
  getSkipReasonsForMacrocycle(program: string, macrocycleNum: number): Promise<Map<number, string | null>>;
  skipWorkout(program: string, macrocycleNum: number, workoutNum: number, reason?: string): Promise<void>;
  unskipWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void>;
  /** Unskips each of `workoutNums` in one write; a workout that isn't skipped is left as it is. */
  unskipWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void>;
}
