import type { SkipReason } from '@lifting-logbook/types';
import { isSkipReason } from '@lifting-logbook/types/values';
import { IWorkoutSkipOverrideRepository, SkippedWorkout, WorkoutSkip } from '../../ports/IWorkoutSkipOverrideRepository';
import { TrainingRow } from '../../ports/ITrainingDataRepository';
import { NumberedStore, colonKey, dropFromMap, numbersInMap, rekeyMap } from './renumber';
import { TrainingStore, numberOf } from './training-data.adapter';

export class InMemoryWorkoutSkipOverrideRepository
  implements IWorkoutSkipOverrideRepository, NumberedStore, TrainingStore
{
  /** Each macrocycle's skipped workouts, with the note and reason given. */
  private readonly store = new Map<string, Map<number, WorkoutSkip>>();

  readonly trainingTable = 'workoutSkipOverrides';

  trainingRows(): TrainingRow[] {
    return [...this.store].flatMap(([key, skipped]) => {
      const { program, macrocycleNum } = colonKey.numberOf(key);
      return [...skipped].map(([workoutNum, { reason, reasonCode }]) => ({ program, macrocycleNum, workoutNum, reason, reasonCode }));
    });
  }

  clearTraining(): void {
    this.store.clear();
  }

  restoreTraining(rows: readonly TrainingRow[]): number {
    let added = 0;
    for (const row of rows) {
      const key = this.key(row.program, numberOf(row, 'macrocycleNum'));
      const skipped = this.store.get(key) ?? new Map<number, WorkoutSkip>();
      if (skipped.has(numberOf(row, 'workoutNum'))) continue;
      skipped.set(numberOf(row, 'workoutNum'), {
        reason: typeof row['reason'] === 'string' ? row['reason'] : null,
        // A snapshot taken before the list (#3339) has no code.
        reasonCode: isSkipReason(row['reasonCode']) ? row['reasonCode'] : null,
      });
      this.store.set(key, skipped);
      added++;
    }
    return added;
  }

  rewriteNumbers(program: string, changes: ReadonlyMap<number, number>): number {
    return rekeyMap(this.store, program, changes, colonKey.numberOf, colonKey.keyWith);
  }

  readonly table = 'workout_skip_override';

  numbersHeld(program: string): Set<number> {
    return numbersInMap(this.store, program, colonKey.numberOf);
  }

  dropNumbers(program: string, macrocycleNums: readonly number[]): void {
    dropFromMap(this.store, program, macrocycleNums, colonKey.numberOf);
  }

  private key(program: string, macrocycleNum: number): string {
    return `${program}:${macrocycleNum}`;
  }

  async getSkipsForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>> {
    return new Set(this.store.get(this.key(program, macrocycleNum))?.keys() ?? []);
  }

  async getSkipReasonsForMacrocycle(program: string, macrocycleNum: number): Promise<Map<number, WorkoutSkip>> {
    return new Map(this.store.get(this.key(program, macrocycleNum)) ?? []);
  }

  async listAllSkips(): Promise<SkippedWorkout[]> {
    return [...this.store].flatMap(([key, skipped]) => {
      const { program, macrocycleNum } = colonKey.numberOf(key);
      return [...skipped].map(([workoutNum, { reasonCode }]) => ({ program, macrocycleNum, workoutNum, reasonCode }));
    });
  }

  async skipWorkout(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    reason?: string,
    reasonCode?: SkipReason,
  ): Promise<void> {
    const k = this.key(program, macrocycleNum);
    const skipped = this.store.get(k) ?? new Map<number, WorkoutSkip>();
    skipped.set(workoutNum, { reason: reason ?? null, reasonCode: reasonCode ?? null });
    this.store.set(k, skipped);
  }

  async unskipWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void> {
    this.store.get(this.key(program, macrocycleNum))?.delete(workoutNum);
  }

  async unskipWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void> {
    const skipped = this.store.get(this.key(program, macrocycleNum));
    for (const workoutNum of workoutNums) skipped?.delete(workoutNum);
  }
}
