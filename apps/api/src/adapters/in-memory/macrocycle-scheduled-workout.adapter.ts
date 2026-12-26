import { IMacrocycleScheduledWorkoutRepository, ScheduledWorkout } from '../../ports/IMacrocycleScheduledWorkoutRepository';
import { TrainingRow } from '../../ports/ITrainingDataRepository';
import { NumberedStore, colonKey, dropFromMap, numbersInMap, rekeyMap } from './renumber';
import { TrainingStore, numberOf } from './training-data.adapter';
import { StoredDueDay, withDueDays } from '../scheduled-workout-due-days';

/** A row as stored: the port's fields and the due day (#2840). */
type StoredWorkout = ScheduledWorkout & Pick<StoredDueDay, 'firstDueDate'>;

export class InMemoryMacrocycleScheduledWorkoutRepository
  implements IMacrocycleScheduledWorkoutRepository, NumberedStore, TrainingStore
{
  private readonly store = new Map<string, StoredWorkout[]>();

  readonly trainingTable = 'macrocycleScheduledWorkouts';

  trainingRows(): TrainingRow[] {
    return [...this.store].flatMap(([key, workouts]) => {
      const { program, macrocycleNum } = colonKey.numberOf(key);
      return workouts.map((w) => ({ ...w, program, macrocycleNum }));
    });
  }

  clearTraining(): void {
    this.store.clear();
  }

  restoreTraining(rows: readonly TrainingRow[]): number {
    let added = 0;
    for (const row of rows) {
      const { program, macrocycleNum: _macrocycleNum, ...workout } = row;
      const key = this.key(program, numberOf(row, 'macrocycleNum'));
      const stored = this.store.get(key) ?? [];
      if (stored.some((w) => w.workoutNum === workout.workoutNum)) continue;
      this.store.set(key, [...stored, workout as unknown as StoredWorkout]);
      added++;
    }
    return added;
  }

  rewriteNumbers(program: string, changes: ReadonlyMap<number, number>): number {
    return rekeyMap(this.store, program, changes, colonKey.numberOf, colonKey.keyWith);
  }

  readonly table = 'macrocycle_scheduled_workout';

  numbersHeld(program: string): Set<number> {
    return numbersInMap(this.store, program, colonKey.numberOf);
  }

  dropNumbers(program: string, macrocycleNums: readonly number[]): void {
    dropFromMap(this.store, program, macrocycleNums, colonKey.numberOf);
  }

  private key(program: string, macrocycleNum: number): string {
    return `${program}:${macrocycleNum}`;
  }

  async getScheduledWorkouts(program: string, macrocycleNum: number): Promise<ScheduledWorkout[]> {
    // The due day is the adapter's own (#2840): readers get the port's fields, as from Prisma.
    return (this.store.get(this.key(program, macrocycleNum)) ?? []).map(({ firstDueDate: _due, ...row }) => row);
  }

  async saveScheduledWorkouts(program: string, macrocycleNum: number, workouts: ScheduledWorkout[]): Promise<void> {
    const key = this.key(program, macrocycleNum);
    this.store.set(key, withDueDays(this.store.get(key) ?? [], workouts, new Date()));
  }
}
