import { Prisma, PrismaClient } from '@prisma/client';
import { ProgramDayGroup, ProgramDayGroupLift } from '@lifting-logbook/types';
import { CreateProgramDayGroupInput, IProgramDayGroupRepository } from '../../ports/IProgramDayGroupRepository';
import { ProgramDayGroupNotFoundError } from '../../ports/errors';

interface ProgramDayGroupRow {
  id: string;
  userId: string;
  program: string;
  offset: number;
  lifts: Prisma.JsonValue;
  createdAt: Date;
}

export class PrismaProgramDayGroupRepository implements IProgramDayGroupRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(program: string): Promise<ProgramDayGroup[]> {
    const rows = await this.prisma.programDayGroup.findMany({
      where: { userId: this.userId, program },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toProgramDayGroup);
  }

  async create(input: CreateProgramDayGroupInput): Promise<ProgramDayGroup> {
    const row = await this.prisma.programDayGroup.create({
      data: {
        userId: this.userId,
        program: input.program,
        offset: input.offset,
        lifts: input.lifts.map(toJsonLift),
      },
    });
    return toProgramDayGroup(row);
  }

  async delete(program: string, id: string): Promise<void> {
    // The PK is `id` alone, so guard on userId, as PrismaSavedGroupRepository does.
    const { count } = await this.prisma.programDayGroup.deleteMany({ where: { id, program, userId: this.userId } });
    if (count === 0) throw new ProgramDayGroupNotFoundError(id);
  }
}

function toJsonLift({ lift, occurrence }: ProgramDayGroupLift): Prisma.InputJsonObject {
  return occurrence ? { lift, occurrence } : { lift };
}

function toProgramDayGroup(row: ProgramDayGroupRow): ProgramDayGroup {
  // Written only by this repository, as a list of { lift, occurrence? } under the API's checks.
  const lifts = Array.isArray(row.lifts) ? row.lifts.flatMap(toLift) : [];
  return { id: row.id, userId: row.userId, program: row.program, offset: row.offset, lifts, createdAt: row.createdAt };
}

function toLift(value: Prisma.JsonValue): ProgramDayGroupLift[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const { lift, occurrence } = value;
  if (typeof lift !== 'string') return [];
  return [typeof occurrence === 'number' && occurrence > 0 ? { lift, occurrence } : { lift }];
}
