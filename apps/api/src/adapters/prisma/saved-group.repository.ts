import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { SavedGroup } from '@lifting-logbook/types';
import { CreateSavedGroupInput, ISavedGroupRepository, UpdateSavedGroupPatch } from '../../ports/ISavedGroupRepository';
import { BarbellComplexConflictError, SavedGroupConflictError, SavedGroupNotFoundError } from '../../ports/errors';
import { isGroupNameHeld, withGroupNameLock } from './group-name-lock';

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

  /**
   * Under the lifter's group-name lock, refused when a complex has the name, ignoring case (#1813);
   * another group with it is refused by the `(userId, lower(name))` index.
   */
  async create(input: CreateSavedGroupInput): Promise<SavedGroup> {
    try {
      const row = await withGroupNameLock(this.prisma, this.userId, 'saved_group.create', async (tx) => {
        if (await isGroupNameHeld(tx, 'barbell_complex', this.userId, input.name)) {
          throw new BarbellComplexConflictError(input.name);
        }
        return tx.savedGroup.create({
          data: { userId: this.userId, name: input.name, lifts: [...input.lifts] },
        });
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
    const data = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.lifts !== undefined ? { lifts: [...patch.lifts] } : {}),
    };
    const { name } = patch;
    try {
      // A rename takes the group-name lock, as a create does (#1813).
      const row =
        name === undefined || name === owned.name
          ? await this.prisma.savedGroup.update({ where: { id }, data })
          : await withGroupNameLock(this.prisma, this.userId, 'saved_group.rename', async (tx) => {
              if (await isGroupNameHeld(tx, 'barbell_complex', this.userId, name)) {
                throw new BarbellComplexConflictError(name);
              }
              return tx.savedGroup.update({ where: { id }, data });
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
