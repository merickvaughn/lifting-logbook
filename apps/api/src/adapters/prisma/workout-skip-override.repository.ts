import { PrismaClient } from '@prisma/client';
import type { SkipReason } from '@lifting-logbook/types';
import { isSkipReason } from '@lifting-logbook/types/values';
import { IWorkoutSkipOverrideRepository, SkippedWorkout, WorkoutSkip } from '../../ports/IWorkoutSkipOverrideRepository';

/** The stored code, which the column's CHECK keeps to the list; null for a skip saved before it. */
function reasonCodeOf(stored: string | null): SkipReason | null {
  return isSkipReason(stored) ? stored : null;
}

export class PrismaWorkoutSkipOverrideRepository implements IWorkoutSkipOverrideRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getSkipsForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>> {
    const rows = await this.prisma.workoutSkipOverride.findMany({
      where: { userId: this.userId, program, macrocycleNum },
      select: { workoutNum: true },
    });
    return new Set(rows.map((r) => r.workoutNum));
  }

  async getSkipReasonsForMacrocycle(program: string, macrocycleNum: number): Promise<Map<number, WorkoutSkip>> {
    const rows = await this.prisma.workoutSkipOverride.findMany({
      where: { userId: this.userId, program, macrocycleNum },
      select: { workoutNum: true, reason: true, reasonCode: true },
    });
    return new Map(rows.map((r) => [r.workoutNum, { reason: r.reason, reasonCode: reasonCodeOf(r.reasonCode) }]));
  }

  async listAllSkips(): Promise<SkippedWorkout[]> {
    const rows = await this.prisma.workoutSkipOverride.findMany({
      where: { userId: this.userId },
      select: { program: true, macrocycleNum: true, workoutNum: true, reasonCode: true },
    });
    return rows.map((r) => ({ ...r, reasonCode: reasonCodeOf(r.reasonCode) }));
  }

  async skipWorkout(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    reason?: string,
    reasonCode?: SkipReason,
  ): Promise<void> {
    const skip = { reason: reason ?? null, reasonCode: reasonCode ?? null };
    await this.prisma.workoutSkipOverride.upsert({
      where: { userId_program_macrocycleNum_workoutNum: { userId: this.userId, program, macrocycleNum, workoutNum } },
      update: { ...skip, skippedAt: new Date() },
      create: { userId: this.userId, program, macrocycleNum, workoutNum, ...skip },
    });
  }

  async unskipWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void> {
    await this.prisma.workoutSkipOverride.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum },
    });
  }

  async unskipWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void> {
    if (workoutNums.length === 0) return;
    await this.prisma.workoutSkipOverride.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum: { in: [...workoutNums] } },
    });
  }
}
