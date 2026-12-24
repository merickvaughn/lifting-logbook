import { IWorkoutEndMarkRepository } from '../../ports/IWorkoutEndMarkRepository';
import { TrainingRow } from '../../ports/ITrainingDataRepository';
import { NumberedStore, colonKey, dropFromMap, numbersInMap, rekeyMap } from './renumber';
import { TrainingStore, numberOf } from './training-data.adapter';

export class InMemoryWorkoutEndMarkRepository implements IWorkoutEndMarkRepository, NumberedStore, TrainingStore {
  /** Each macrocycle's ended workouts, with when each was ended. */
  private readonly store = new Map<string, Map<number, Date>>();

  readonly trainingTable = 'workoutEndMarks';

  trainingRows(): TrainingRow[] {
    return [...this.store].flatMap(([key, ended]) => {
      const { program, macrocycleNum } = colonKey.numberOf(key);
      return [...ended].map(([workoutNum, endedAt]) => ({ program, macrocycleNum, workoutNum, endedAt }));
    });
  }

  clearTraining(): void {
    this.store.clear();
  }

  restoreTraining(rows: readonly TrainingRow[]): number {
    let added = 0;
    for (const row of rows) {
      const key = this.key(row.program, numberOf(row, 'macrocycleNum'));
      const ended = this.store.get(key) ?? new Map<number, Date>();
      if (ended.has(numberOf(row, 'workoutNum'))) continue;
      ended.set(numberOf(row, 'workoutNum'), row['endedAt'] instanceof Date ? row['endedAt'] : new Date());
      this.store.set(key, ended);
      added++;
    }
    return added;
  }

  rewriteNumbers(program: string, changes: ReadonlyMap<number, number>): number {
    return rekeyMap(this.store, program, changes, colonKey.numberOf, colonKey.keyWith);
  }

  readonly table = 'workout_end_mark';

  numbersHeld(program: string): Set<number> {
    return numbersInMap(this.store, program, colonKey.numberOf);
  }

  dropNumbers(program: string, macrocycleNums: readonly number[]): void {
    dropFromMap(this.store, program, macrocycleNums, colonKey.numberOf);
  }

  private key(program: string, macrocycleNum: number): string {
    return `${program}:${macrocycleNum}`;
  }

  async getEndedForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>> {
    return new Set(this.store.get(this.key(program, macrocycleNum))?.keys() ?? []);
  }

  async endWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void> {
    const k = this.key(program, macrocycleNum);
    const ended = this.store.get(k) ?? new Map<number, Date>();
    ended.set(workoutNum, new Date());
    this.store.set(k, ended);
  }

  async endWorkouts(program: string, workouts: readonly { macrocycleNum: number; workoutNum: number }[]): Promise<void> {
    const endedAt = new Date();
    for (const { macrocycleNum, workoutNum } of workouts) {
      const k = this.key(program, macrocycleNum);
      const ended = this.store.get(k) ?? new Map<number, Date>();
      if (!ended.has(workoutNum)) ended.set(workoutNum, endedAt);
      this.store.set(k, ended);
    }
  }

  async clearEnds(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void> {
    const ended = this.store.get(this.key(program, macrocycleNum));
    for (const workoutNum of workoutNums) ended?.delete(workoutNum);
  }
}
