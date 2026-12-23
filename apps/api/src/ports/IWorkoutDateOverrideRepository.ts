export interface IWorkoutDateOverrideRepository {
  getOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
  ): Promise<Date | null>;

  getOverridesForMacrocycle(
    program: string,
    macrocycleNum: number,
  ): Promise<Map<number, Date>>;

  upsertOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    newDate: Date,
  ): Promise<void>;

  /** Removes the overrides of `workoutNums`, as a shortened macrocycle drops those workouts (#2726). */
  deleteOverrides(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void>;
}
