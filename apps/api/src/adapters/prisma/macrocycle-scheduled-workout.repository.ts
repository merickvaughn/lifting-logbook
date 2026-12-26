import { PrismaClient } from '@prisma/client';
import { IMacrocycleScheduledWorkoutRepository, ScheduledWorkout } from '../../ports/IMacrocycleScheduledWorkoutRepository';
import { withDueDays } from '../scheduled-workout-due-days';
import { runBatch } from './prisma-tx.util';

export class PrismaMacrocycleScheduledWorkoutRepository implements IMacrocycleScheduledWorkoutRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getScheduledWorkouts(program: string, macrocycleNum: number): Promise<ScheduledWorkout[]> {
    const rows = await this.prisma.macrocycleScheduledWorkout.findMany({
      where: { userId: this.userId, program, macrocycleNum },
      orderBy: { workoutNum: 'asc' },
    });
    return rows.map((r) => ({
      workoutNum: r.workoutNum,
      weekNum: r.weekNum,
      scheduledDate: r.scheduledDate,
    }));
  }

  async saveScheduledWorkouts(program: string, macrocycleNum: number, workouts: ScheduledWorkout[]): Promise<void> {
    // deleteMany + createMany replaces the full row set for (userId, program, macrocycleNum).
    // Concurrent macrocycle creation (e.g., double-submit) can race and hit the unique constraint.
    // Acceptable given macrocycle creation is a rare, deliberate user action; harden with
    // upsert-per-row semantics if this surfaces in practice.
    // The rows being replaced decide which due days stay (#2840). The re-date and the length change
    // read them under the macrocycle write lock (lockForRenumbering), so nothing else rewrites them
    // between this read and the batch.
    const previous = await this.prisma.macrocycleScheduledWorkout.findMany({
      where: { userId: this.userId, program, macrocycleNum },
      select: { workoutNum: true, scheduledDate: true, firstDueDate: true },
    });
    const rows = withDueDays(previous, workouts, new Date());
    await runBatch(this.prisma, (db) => [
      db.macrocycleScheduledWorkout.deleteMany({
        where: { userId: this.userId, program, macrocycleNum },
      }),
      db.macrocycleScheduledWorkout.createMany({
        data: rows.map((w) => ({
          userId: this.userId,
          program,
          macrocycleNum,
          workoutNum: w.workoutNum,
          weekNum: w.weekNum,
          scheduledDate: w.scheduledDate,
          firstDueDate: w.firstDueDate,
        })),
      }),
    ]);
  }
}
