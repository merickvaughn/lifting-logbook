import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { ProposedAddition } from '@lifting-logbook/types';
import {
  CreateProposedAdditionInput,
  IProposedAdditionRepository,
  UpdateProposedAdditionPatch,
} from '../../ports/IProposedAdditionRepository';
import { ProposedAdditionNotFoundError } from '../../ports/errors';

interface ProposedAdditionRow {
  id: string;
  userId: string;
  lift: string;
  programId: string | null;
  day: number | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export class PrismaProposedAdditionRepository implements IProposedAdditionRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(): Promise<ProposedAddition[]> {
    const rows = await this.prisma.proposedAddition.findMany({
      where: { userId: this.userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toProposedAddition);
  }

  async create(input: CreateProposedAdditionInput): Promise<ProposedAddition> {
    const row = await this.prisma.proposedAddition.create({ data: { userId: this.userId, ...input } });
    return toProposedAddition(row);
  }

  async update(id: string, patch: UpdateProposedAdditionPatch): Promise<ProposedAddition> {
    // The PK is `id` alone, so guard on userId, as PrismaSavedGroupRepository does.
    const owned = await this.prisma.proposedAddition.findFirst({ where: { id, userId: this.userId } });
    if (!owned) throw new ProposedAdditionNotFoundError(id);
    // A day left from a program deleted since (ON DELETE SET NULL keeps it) is cleared on write.
    const data = owned.programId === null && patch.programId === undefined ? { ...patch, day: null } : patch;
    try {
      return toProposedAddition(await this.prisma.proposedAddition.update({ where: { id }, data }));
    } catch (e) {
      // The row can go between the ownership read and the write.
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2025') throw new ProposedAdditionNotFoundError(id);
      throw e;
    }
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.proposedAddition.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new ProposedAdditionNotFoundError(id);
  }
}

/** Deleting a program sets `programId` null and leaves `day`; with no program there is no day. */
function toProposedAddition(row: ProposedAdditionRow): ProposedAddition {
  return { ...row, day: row.programId === null ? null : row.day };
}
