/**
 * The workouts the lifter ended, with Finish workout or End workout (#2797, #2850). A workout with
 * logged sets and no mark is partly logged.
 */
export interface IWorkoutEndMarkRepository {
  /** The ended workouts of a macrocycle, by `workoutNum`. */
  getEndedForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>>;
  /** Marks a workout ended; marking it again keeps one mark, with the later time. */
  endWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void>;
  /**
   * Marks these workouts ended in one write: a workout without a mark gets one, and a mark already
   * there keeps its time.
   */
  endWorkouts(program: string, workouts: readonly { macrocycleNum: number; workoutNum: number }[]): Promise<void>;
  /** Clears the marks of these workouts of a macrocycle in one write; a workout with none is left as it is. */
  clearEnds(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void>;
}
