import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import { PhaseSetting, PhaseStretch } from '@lifting-logbook/types';
import { CreatePhaseStretchInput, IPhaseStretchRepository, UpdatePhaseStretchPatch } from '../../ports/IPhaseStretchRepository';
import { PhaseStretchNotFoundError } from '../../ports/errors';

interface PhaseStretchRow {
  id: string;
  userId: string;
  setting: string;
  phase: string;
  startDate: Date;
  endDate: Date | null;
  createdAt: Date;
}

// A `DATE` column is written and read by Prisma as midnight UTC on the day.
const toDbDate = parseIsoDate;
const fromDbDate = toIsoDate;

export class PrismaPhaseStretchRepository implements IPhaseStretchRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(): Promise<PhaseStretch[]> {
    const rows = await this.prisma.phaseStretch.findMany({
      where: { userId: this.userId },
      orderBy: [{ setting: 'asc' }, { startDate: 'asc' }],
    });
    return rows.map(toPhaseStretch);
  }

  async create(input: CreatePhaseStretchInput): Promise<PhaseStretch> {
    const row = await this.prisma.phaseStretch.create({
      data: {
        userId: this.userId,
        setting: input.setting,
        phase: input.phase,
        startDate: toDbDate(input.startDate),
        endDate: input.endDate === null ? null : toDbDate(input.endDate),
      },
    });
    return toPhaseStretch(row);
  }

  async update(id: string, patch: UpdatePhaseStretchPatch): Promise<PhaseStretch> {
    // The PK is `id` alone, so guard on userId, as PrismaSavedGroupRepository does.
    const owned = await this.prisma.phaseStretch.findFirst({ where: { id, userId: this.userId } });
    if (!owned) throw new PhaseStretchNotFoundError(id);
    try {
      const row = await this.prisma.phaseStretch.update({
        where: { id },
        data: {
          ...(patch.phase !== undefined ? { phase: patch.phase } : {}),
          ...(patch.startDate !== undefined ? { startDate: toDbDate(patch.startDate) } : {}),
          ...(patch.endDate !== undefined ? { endDate: patch.endDate === null ? null : toDbDate(patch.endDate) } : {}),
        },
      });
      return toPhaseStretch(row);
    } catch (e) {
      // A row can go between the ownership read and the write; P2025 is the documented not found.
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2025') throw new PhaseStretchNotFoundError(id);
      throw e;
    }
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.phaseStretch.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new PhaseStretchNotFoundError(id);
  }
}

function toPhaseStretch(row: PhaseStretchRow): PhaseStretch {
  return {
    id: row.id,
    userId: row.userId,
    // Written only by this repository, under the API's checks.
    setting: row.setting as PhaseSetting,
    phase: row.phase,
    startDate: fromDbDate(row.startDate),
    endDate: row.endDate === null ? null : fromDbDate(row.endDate),
    createdAt: row.createdAt,
  };
}
