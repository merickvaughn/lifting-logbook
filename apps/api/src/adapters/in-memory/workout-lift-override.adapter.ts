import {
  LiftOverride,
  IWorkoutLiftOverrideRepository,
  isLaterOccurrenceAdd,
  supersededActions,
} from '../../ports/IWorkoutLiftOverrideRepository';
import { LiftOverrideConflictError } from '../../ports/errors';
import { TrainingRow } from '../../ports/ITrainingDataRepository';
import { NumberedStore, dropFromMap, nulKey, numbersInMap, rekeyMap } from './renumber';
import { TrainingStore, numberOf } from './training-data.adapter';

export class InMemoryWorkoutLiftOverrideRepository
  implements IWorkoutLiftOverrideRepository, NumberedStore, TrainingStore
{
  private readonly store = new Map<string, LiftOverride[]>();

  readonly trainingTable = 'workoutLiftOverrides';

  trainingRows(): TrainingRow[] {
    return [...this.store].flatMap(([key, overrides]) => {
      const [program = '', macrocycleNum, workoutNum] = key.split('\0');
      return overrides.map((o) => ({ ...o, program, macrocycleNum: Number(macrocycleNum), workoutNum: Number(workoutNum) }));
    });
  }

  clearTraining(): void {
    this.store.clear();
  }

  restoreTraining(rows: readonly TrainingRow[]): number {
    let added = 0;
    for (const row of rows) {
      const { program, macrocycleNum: _macrocycleNum, workoutNum: _workoutNum, ...rest } = row;
      // A snapshot taken before #1109 has no `occurrence`: every row was occurrence 0, as the
      // Prisma column's default restores it. Stored like `upsertOverride`'s, present only above 0.
      const { occurrence, ...fields } = rest as unknown as LiftOverride;
      const override: LiftOverride = { ...fields, ...(occurrence ? { occurrence } : {}) };
      const key = this.key(program, numberOf(row, 'macrocycleNum'), numberOf(row, 'workoutNum'));
      const stored = this.store.get(key) ?? [];
      // One row per lift, action and occurrence, as the Prisma unique key has it.
      if (
        stored.some(
          (o) => o.lift === override.lift && o.action === override.action && (o.occurrence ?? 0) === (occurrence ?? 0),
        )
      ) {
        continue;
      }
      this.store.set(key, [...stored, override]);
      added++;
    }
    return added;
  }

  rewriteNumbers(program: string, changes: ReadonlyMap<number, number>): number {
    return rekeyMap(this.store, program, changes, nulKey.numberOf, nulKey.keyWith);
  }

  readonly table = 'workout_lift_override';

  numbersHeld(program: string): Set<number> {
    return numbersInMap(this.store, program, nulKey.numberOf);
  }

  dropNumbers(program: string, macrocycleNums: readonly number[]): void {
    dropFromMap(this.store, program, macrocycleNums, nulKey.numberOf);
  }

  private key(program: string, macrocycleNum: number, workoutNum: number): string {
    // Null byte delimiter — program slugs cannot contain \0, unambiguous even for slugs like "5-3-1".
    return `${program}\0${macrocycleNum}\0${workoutNum}`;
  }

  async getOverrides(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
  ): Promise<LiftOverride[]> {
    return this.store.get(this.key(program, macrocycleNum, workoutNum)) ?? [];
  }

  async getOverridesForMacrocycle(
    program: string,
    macrocycleNum: number,
  ): Promise<Map<number, LiftOverride[]>> {
    const byWorkout = new Map<number, LiftOverride[]>();
    for (const [k, overrides] of this.store) {
      const [p, m, w] = k.split('\0');
      if (p === program && Number(m) === macrocycleNum && overrides.length > 0) {
        byWorkout.set(Number(w), [...overrides]);
      }
    }
    return byWorkout;
  }

  async upsertOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    override: LiftOverride,
  ): Promise<void> {
    const k = this.key(program, macrocycleNum, workoutNum);
    // A re-saved override moves to the end — the order each was last written,
    // matching the Prisma adapter, which re-creates the row (issue #1014). It
    // replaces only the same lift occurrence's overrides of `supersededActions`: a
    // replace keeps the lift's add (#1026).
    const stored = this.store.get(k) ?? [];
    const occurrence = override.occurrence ?? 0;
    if (
      isLaterOccurrenceAdd(override) &&
      stored.some((o) => o.lift === override.lift && o.action === 'add' && (o.occurrence ?? 0) === occurrence)
    ) {
      throw new LiftOverrideConflictError(override.lift);
    }
    const superseded = supersededActions(override);
    // Only the same occurrence's: an override of another occurrence of the lift stays (#1637).
    const others = stored.filter(
      (o) => o.lift !== override.lift || !superseded.includes(o.action) || (o.occurrence ?? 0) !== occurrence,
    );
    this.store.set(k, [...others, override]);
  }

  /**
   * No lock: the in-memory store has no transaction to hold one in, so two requests' read, number
   * and save can interleave across their awaits. Dev and tests accept that race.
   */
  async lockOverrides(): Promise<void> {}

  async restoreOccurrence(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
    occurrence: number,
  ): Promise<void> {
    const k = this.key(program, macrocycleNum, workoutNum);
    const stored = this.store.get(k) ?? [];
    this.store.set(
      k,
      stored.filter((o) => o.lift !== lift || o.action !== 'remove' || (o.occurrence ?? 0) !== occurrence),
    );
  }

  async dropOverrides(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    rows: readonly LiftOverride[],
  ): Promise<void> {
    const k = this.key(program, macrocycleNum, workoutNum);
    const same = (a: LiftOverride, b: LiftOverride) =>
      a.lift === b.lift && a.action === b.action && (a.occurrence ?? 0) === (b.occurrence ?? 0);
    this.store.set(
      k,
      (this.store.get(k) ?? []).filter((o) => !rows.some((r) => same(o, r))),
    );
  }

  async deleteOverridesForWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void> {
    for (const workoutNum of workoutNums) this.store.delete(this.key(program, macrocycleNum, workoutNum));
  }

  async deleteOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
    occurrence: number,
  ): Promise<void> {
    const k = this.key(program, macrocycleNum, workoutNum);
    const existing = this.store.get(k) ?? [];
    this.store.set(
      k,
      existing.filter((o) => o.lift !== lift || (o.occurrence ?? 0) !== occurrence),
    );
  }
}
