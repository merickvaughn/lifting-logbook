import {
  LiftRecord,
  NotedSet,
  SetSlot,
  buildLiftRecordId,
  liftIdFor,
  liftRecordNaturalKey,
  liftSpellings,
  withHoldsMax,
  amountsForModifications,
  withModificationAmounts,
  withModifications,
  withSetStructure,
} from '@lifting-logbook/core';
import {
  DateRange,
  dateRangesByMacrocycle,
  ILiftRecordRepository,
  LastSessionsBefore,
  LiftRecordUpdates,
  LoggedSetCount,
  latestWorkoutByLift,
  setsByLift,
  workoutSetsCollide,
  workoutSetsCollideError,
} from '../../ports/ILiftRecordRepository';
import { TrainingRow } from '../../ports/ITrainingDataRepository';
import { NumberedStore } from './renumber';
import { TrainingStore } from './training-data.adapter';

function setKey(program: string, r: Pick<LiftRecord, 'macrocycleNum' | 'workoutNum' | 'date' | 'lift' | 'occurrence' | 'setNum'>): string {
  return [program, r.macrocycleNum, r.workoutNum, r.date.getTime(), r.lift, r.occurrence ?? 0, r.setNum].join('\0');
}

export class InMemoryLiftRecordRepository implements ILiftRecordRepository, NumberedStore, TrainingStore {
  constructor(private readonly store: Map<string, LiftRecord[]>) {}

  readonly trainingTable = 'liftRecords';

  trainingRows(): TrainingRow[] {
    return [...this.store].flatMap(([program, rows]) =>
      rows.map((r) => ({ ...r, program, occurrence: r.occurrence ?? 0, modifications: r.modifications ?? [] })),
    );
  }

  clearTraining(): void {
    // The map is shared with the workout and modification stores, so it's emptied, not replaced.
    this.store.clear();
  }

  restoreTraining(rows: readonly TrainingRow[]): number {
    const held = new Set(this.trainingRows().map((r) => setKey(r.program, r as unknown as LiftRecord)));
    const added = new Map<string, LiftRecord[]>();
    for (const { program, ...row } of rows) {
      const record = row as unknown as LiftRecord;
      const key = setKey(program, record);
      if (held.has(key)) continue;
      held.add(key);
      const list = added.get(program) ?? [];
      list.push(record);
      added.set(program, list);
    }
    let count = 0;
    for (const [program, records] of added) {
      this.store.set(program, [...(this.store.get(program) ?? []), ...records]);
      count += records.length;
    }
    return count;
  }

  rewriteNumbers(program: string, changes: ReadonlyMap<number, number>): number {
    const stored = this.store.get(program);
    if (!stored) return 0;
    let moved = 0;
    const records = stored.map((r) => {
      const to = changes.get(r.macrocycleNum);
      if (to === undefined) return r;
      moved++;
      return { ...r, macrocycleNum: to };
    });
    this.store.set(program, records);
    return moved;
  }

  readonly table = 'lift_record';

  numbersHeld(program: string): Set<number> {
    return new Set((this.store.get(program) ?? []).map((r) => r.macrocycleNum));
  }

  dropNumbers(program: string, macrocycleNums: readonly number[]): void {
    const stored = this.store.get(program);
    if (stored) this.store.set(program, stored.filter((r) => !macrocycleNums.includes(r.macrocycleNum)));
  }

  async getLiftRecords(program: string, macrocycleNum: number, workoutNum?: number): Promise<LiftRecord[]> {
    return (this.store.get(program) ?? []).filter(
      (r) => r.macrocycleNum === macrocycleNum && (workoutNum === undefined || r.workoutNum === workoutNum),
    );
  }

  async getAllLiftRecords(program: string): Promise<LiftRecord[]> {
    return [...(this.store.get(program) ?? [])];
  }

  async getLoggedWorkoutNums(program: string, macrocycleNum: number): Promise<Set<number>> {
    return new Set(
      (this.store.get(program) ?? [])
        .filter((r) => r.macrocycleNum === macrocycleNum)
        .map((r) => r.workoutNum),
    );
  }

  async getLoggedSetCounts(program: string, macrocycleNum: number): Promise<LoggedSetCount[]> {
    const counts = new Map<string, LoggedSetCount>();
    for (const r of this.store.get(program) ?? []) {
      if (r.macrocycleNum !== macrocycleNum) continue;
      const occurrence = r.occurrence ?? 0;
      // The workout page's rule for a set in a complex (workouts.controller.ts).
      const inComplex = Boolean(r.complex) && r.complexRound != null;
      const key = JSON.stringify([r.workoutNum, r.lift, occurrence, inComplex]);
      const count = counts.get(key);
      if (count) {
        count.sets += 1;
        if (r.date < count.firstDate) count.firstDate = r.date;
      } else {
        counts.set(key, { workoutNum: r.workoutNum, lift: r.lift, occurrence, inComplex, sets: 1, firstDate: r.date });
      }
    }
    return [...counts.values()];
  }

  async countLiftRecords(program: string, macrocycleNum: number): Promise<number> {
    return (this.store.get(program) ?? []).filter((r) => r.macrocycleNum === macrocycleNum).length;
  }

  async getLastSessions(
    program: string,
    macrocycleNum: number,
    lifts: readonly string[],
    { workoutNum, through }: LastSessionsBefore,
  ): Promise<Map<string, LiftRecord[]>> {
    const wanted = new Set(lifts.flatMap(liftSpellings));
    const sets = (this.store.get(program) ?? []).filter(
      (r) =>
        r.macrocycleNum === macrocycleNum &&
        r.workoutNum !== workoutNum &&
        !r.occurrence &&
        !r.complex &&
        wanted.has(r.lift) &&
        r.date.getTime() <= through.getTime(),
    );
    const latest = latestWorkoutByLift(sets);
    return setsByLift(sets.filter((r) => latest.get(liftIdFor(r.lift)) === r.workoutNum));
  }

  async getRecordsForLifts(lifts: readonly string[], through: Date, from?: Date): Promise<LiftRecord[]> {
    const wanted = new Set(lifts.flatMap(liftSpellings));
    return [...this.store.values()]
      .flat()
      .filter(
        (r) =>
          wanted.has(r.lift) &&
          r.date.getTime() <= through.getTime() &&
          (from === undefined || r.date.getTime() >= from.getTime()),
      );
  }

  async getNotedSets(lifts: readonly string[]): Promise<NotedSet[]> {
    const wanted = new Set(lifts.flatMap(liftSpellings));
    return [...this.store.values()]
      .flat()
      .filter((r) => wanted.has(r.lift) && r.notes !== '')
      .map(({ date, lift, notes }) => ({ date, lift, notes }));
  }

  async getRecordedPrograms(): Promise<string[]> {
    return [...this.store].filter(([, rows]) => rows.length > 0).map(([program]) => program);
  }

  async getLoggedLifts(program: string): Promise<string[]> {
    return [...new Set((this.store.get(program) ?? []).map((r) => r.lift))];
  }

  async getProgramRecordsForLifts(program: string, lifts: readonly string[]): Promise<LiftRecord[]> {
    const wanted = new Set(lifts);
    return (this.store.get(program) ?? []).filter((r) => wanted.has(r.lift));
  }

  async appendLiftRecords(program: string, records: LiftRecord[]): Promise<number> {
    // Mirror Prisma's createMany({ skipDuplicates: true }) on the natural-key
    // unique constraint: rows whose key already exists (or repeats within this
    // batch) are skipped, and the return value is the count actually inserted.
    const existing = this.store.get(program) ?? [];
    const seenKeys = new Set(existing.map(liftRecordNaturalKey));
    const toInsert: LiftRecord[] = [];
    for (const r of records) {
      const key = liftRecordNaturalKey(r);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      toInsert.push(r);
    }
    this.store.set(program, [...existing, ...toInsert]);
    return toInsert.length;
  }

  async findStoredSets(slots: readonly SetSlot[]): Promise<LiftRecord[]> {
    const wanted = new Set(
      slots.flatMap(({ date, lift }) => liftSpellings(lift).map((spelling) => `${date.getTime()}|${spelling}`)),
    );
    return [...this.store.values()].flat().filter((r) => wanted.has(`${r.date.getTime()}|${r.lift}`));
  }

  async updateLiftRecord(
    program: string,
    id: string,
    updates: LiftRecordUpdates,
    check?: (stored: LiftRecord) => Promise<void>,
  ): Promise<LiftRecord | null> {
    const find = () => (this.store.get(program) ?? []).find((r) => buildLiftRecordId(r.program, r) === id);
    let stored = find();
    // The check awaits, so another update can land while it runs: check again until the set it
    // passed is still the stored one, then write with no await in between (#1779).
    while (stored && check) {
      await check(stored);
      const now = find();
      if (now === stored) break;
      stored = now;
    }
    if (!stored) return null;
    const records = this.store.get(program) ?? [];
    const idx = records.indexOf(stored);
    const { modifications, modificationAmounts, holdsMax, setGroup, setStyle, stages, ...current } = stored;
    const nextModifications = updates.modifications ?? modifications;
    const updated: LiftRecord = {
      ...current,
      weight: updates.weight ?? current.weight,
      reps: updates.reps ?? current.reps,
      notes: updates.notes ?? current.notes,
      ...withModifications(nextModifications),
      ...withModificationAmounts(
        updates.modificationAmounts ?? amountsForModifications(modificationAmounts, nextModifications),
      ),
      ...withHoldsMax(updates.holdsMax ?? holdsMax),
      ...withSetStructure(
        updates.setGroup === undefined ? setGroup : updates.setGroup,
        updates.setStyle === undefined ? setStyle : updates.setStyle,
        updates.stages === undefined ? stages : updates.stages,
      ),
    };
    const next = [...records];
    next[idx] = updated;
    this.store.set(program, next);
    return updated;
  }

  async deleteLiftRecordsByNaturalKeys(program: string, naturalKeys: string[]): Promise<number> {
    if (naturalKeys.length === 0) return 0;
    const keySet = new Set(naturalKeys);
    const before = this.store.get(program) ?? [];
    const after = before.filter((r) => !keySet.has(liftRecordNaturalKey(r)));
    this.store.set(program, after);
    return before.length - after.length;
  }

  async moveWorkoutSets(program: string, macrocycleNum: number, workoutNum: number, date: Date): Promise<number> {
    const records = this.store.get(program) ?? [];
    const inWorkout = (r: LiftRecord) => r.macrocycleNum === macrocycleNum && r.workoutNum === workoutNum;
    const moving = records.filter(inWorkout);
    if (workoutSetsCollide(moving)) throw workoutSetsCollideError();
    this.store.set(program, records.map((r) => (inWorkout(r) ? { ...r, date } : r)));
    return moving.length;
  }

  async renumberWorkoutSets(program: string, macrocycleNum: number, moves: ReadonlyMap<number, number>): Promise<number> {
    let moved = 0;
    const records = (this.store.get(program) ?? []).map((r) => {
      const to = r.macrocycleNum === macrocycleNum ? moves.get(r.workoutNum) : undefined;
      if (to === undefined) return r;
      moved++;
      return { ...r, workoutNum: to };
    });
    this.store.set(program, records);
    return moved;
  }

  async getMacrocycleDateRanges(program: string, macrocycleNum?: number): Promise<Map<number, DateRange>> {
    const records = this.store.get(program) ?? [];
    return dateRangesByMacrocycle(
      macrocycleNum === undefined ? records : records.filter((r) => r.macrocycleNum === macrocycleNum),
    );
  }
}
