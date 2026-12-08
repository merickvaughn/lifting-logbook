import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { SavedGroup } from '@lifting-logbook/types';
import { CreateSavedGroupInput, ISavedGroupRepository, UpdateSavedGroupPatch } from '../../ports/ISavedGroupRepository';
import { SavedGroupConflictError, SavedGroupNotFoundError } from '../../ports/errors';

interface SavedGroupRow {
  id: string;
  userId: string;
  name: string;
  lifts: Prisma.JsonValue;
  createdAt: Date;
}

export class PrismaSavedGroupRepository implements ISavedGroupRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(): Promise<SavedGroup[]> {
    const rows = await this.prisma.savedGroup.findMany({
      where: { userId: this.userId },
      orderBy: { name: 'asc' },
    });
    return rows.map(toSavedGroup);
  }

  async create(input: CreateSavedGroupInput): Promise<SavedGroup> {
    try {
      const row = await this.prisma.savedGroup.create({
        data: { userId: this.userId, name: input.name, lifts: [...input.lifts] },
      });
      return toSavedGroup(row);
    } catch (e) {
      throw translateWriteError(e, '', input.name);
    }
  }

  async update(id: string, patch: UpdateSavedGroupPatch): Promise<SavedGroup> {
    // The PK is `id` alone, so guard on userId, as PrismaBarbellComplexRepository does.
    const owned = await this.prisma.savedGroup.findFirst({ where: { id, userId: this.userId } });
    if (!owned) throw new SavedGroupNotFoundError(id);
    try {
      const row = await this.prisma.savedGroup.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.lifts !== undefined ? { lifts: [...patch.lifts] } : {}),
        },
      });
      return toSavedGroup(row);
    } catch (e) {
      throw translateWriteError(e, id, patch.name ?? owned.name);
    }
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.savedGroup.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new SavedGroupNotFoundError(id);
  }
}

/** A row can go between the ownership read and the write, so P2025 is the documented not found. */
function translateWriteError(e: unknown, id: string, name: string): unknown {
  if (e instanceof PrismaClientKnownRequestError) {
    if (e.code === 'P2002') return new SavedGroupConflictError(name);
    if (e.code === 'P2025') return new SavedGroupNotFoundError(id);
  }
  return e;
}

function toSavedGroup(row: SavedGroupRow): SavedGroup {
  // Written only by this repository, as a list of strings under the API's checks.
  const lifts = Array.isArray(row.lifts) ? row.lifts.filter((lift): lift is string => typeof lift === 'string') : [];
  return { id: row.id, userId: row.userId, name: row.name, lifts, createdAt: row.createdAt };
}
