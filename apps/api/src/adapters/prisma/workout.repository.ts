import { PrismaClient } from '@prisma/client';
import { LiftRecord, complexColumns, withLoggedBodyWeight, withPlannedWeight } from '@lifting-logbook/core';
import { IWorkoutRepository } from '../../ports/IWorkoutRepository';
import { WorkoutNotFoundError } from '../../ports/errors';
import { rowToLiftRecord, setStructureData } from './lift-record.repository';
import { runBatch } from './prisma-tx.util';

export class PrismaWorkoutRepository implements IWorkoutRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<LiftRecord[]> {
    const rows = await this.prisma.liftRecord.findMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum },
      orderBy: [{ lift: 'asc' }, { setNum: 'asc' }],
    });
    if (rows.length === 0) throw new WorkoutNotFoundError(program, macrocycleNum, workoutNum);
    return rows.map(rowToLiftRecord);
  }

  async saveWorkout(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    records: LiftRecord[],
  ): Promise<void> {
    await runBatch(this.prisma, (db) => [
      db.liftRecord.deleteMany({
        where: { userId: this.userId, program, macrocycleNum, workoutNum },
      }),
      db.liftRecord.createMany({
        data: records.map((r) => ({
          userId: this.userId,
          program,
          macrocycleNum,
          workoutNum,
          date: r.date,
          lift: r.lift,
          occurrence: r.occurrence ?? 0,
          setNum: r.setNum,
          weight: r.weight,
          reps: r.reps,
          notes: r.notes,
          modifications: r.modifications ?? [],
          modificationAmounts: r.modificationAmounts ?? {},
          ...complexColumns(r),
          holdsMax: r.holdsMax ?? false,
          overTime: r.overTime ?? false,
          ...withPlannedWeight(r.plannedWeight),
          ...withLoggedBodyWeight(r.loggedBodyWeight),
          ...setStructureData(r),
        })),
      }),
    ]);
  }
}
