import { PrismaClient } from '@prisma/client';
import { IWorkoutEndMarkRepository } from '../../ports/IWorkoutEndMarkRepository';

export class PrismaWorkoutEndMarkRepository implements IWorkoutEndMarkRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getEndedForMacrocycle(program: string, macrocycleNum: number): Promise<Set<number>> {
    const rows = await this.prisma.workoutEndMark.findMany({
      where: { userId: this.userId, program, macrocycleNum },
      select: { workoutNum: true },
    });
    return new Set(rows.map((r) => r.workoutNum));
  }

  async endWorkout(program: string, macrocycleNum: number, workoutNum: number): Promise<void> {
    await this.prisma.workoutEndMark.upsert({
      where: { userId_program_macrocycleNum_workoutNum: { userId: this.userId, program, macrocycleNum, workoutNum } },
      update: { endedAt: new Date() },
      create: { userId: this.userId, program, macrocycleNum, workoutNum },
    });
  }

  async clearEnd(program: string, macrocycleNum: number, workoutNum: number): Promise<void> {
    await this.prisma.workoutEndMark.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum },
    });
  }
}
