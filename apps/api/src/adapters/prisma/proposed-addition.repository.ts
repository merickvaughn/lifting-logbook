import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { ProposedAddition } from '@lifting-logbook/types';
import {
  CreateProposedAdditionInput,
  IProposedAdditionRepository,
  UpdateProposedAdditionPatch,
} from '../../ports/IProposedAdditionRepository';
import { InvalidRequestError, ProposedAdditionNotFoundError } from '../../ports/errors';

/**
 * The table holds the "a day needs a program" rule itself: a trigger clears `day` whenever
 * `programId` is null, including when deleting the program sets it null, so rows are read as they
 * are.
 */
export class PrismaProposedAdditionRepository implements IProposedAdditionRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(): Promise<ProposedAddition[]> {
    return this.prisma.proposedAddition.findMany({
      where: { userId: this.userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async get(id: string): Promise<ProposedAddition> {
    const row = await this.prisma.proposedAddition.findFirst({ where: { id, userId: this.userId } });
    if (!row) throw new ProposedAdditionNotFoundError(id);
    return row;
  }

  async count(): Promise<number> {
    return this.prisma.proposedAddition.count({ where: { userId: this.userId } });
  }

  async create(input: CreateProposedAdditionInput): Promise<ProposedAddition> {
    try {
      return await this.prisma.proposedAddition.create({ data: { userId: this.userId, ...input } });
    } catch (e) {
      throw programGoneError(e, input.programId);
    }
  }

  async update(id: string, patch: UpdateProposedAdditionPatch): Promise<ProposedAddition> {
    // The PK is `id` alone, so the write is guarded on userId, as PrismaSavedGroupRepository does.
    try {
      const { count } = await this.prisma.proposedAddition.updateMany({ where: { id, userId: this.userId }, data: patch });
      if (count === 0) throw new ProposedAdditionNotFoundError(id);
    } catch (e) {
      throw programGoneError(e, patch.programId);
    }
    return this.get(id);
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.proposedAddition.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new ProposedAdditionNotFoundError(id);
  }
}

/**
 * The program checked a moment ago can be deleted before the write: the foreign key refuses it
 * (P2003), which is the caller's bad input, not a server fault.
 */
function programGoneError(e: unknown, programId: string | null | undefined): unknown {
  if (e instanceof PrismaClientKnownRequestError && e.code === 'P2003' && programId) {
    return new InvalidRequestError(`'${programId}' is not one of your programs`);
  }
  return e;
}
