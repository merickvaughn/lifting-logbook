import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { BarbellComplex, ComplexComponent, ComplexInterval } from '@lifting-logbook/types';
import { complexIntervalOf } from '@lifting-logbook/core';
import {
  CreateBarbellComplexInput,
  IBarbellComplexRepository,
  UpdateBarbellComplexPatch,
} from '../../ports/IBarbellComplexRepository';
import { BarbellComplexConflictError, BarbellComplexNotFoundError, SavedGroupConflictError } from '../../ports/errors';
import { isGroupNameHeld, withGroupNameLock } from './group-name-lock';

interface BarbellComplexRow {
  id: string;
  userId: string;
  name: string;
  components: Prisma.JsonValue;
  workSeconds: number | null;
  restSeconds: number | null;
  rounds: number | null;
  trainingMax: number | null;
  createdAt: Date;
}

export class PrismaBarbellComplexRepository implements IBarbellComplexRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(): Promise<BarbellComplex[]> {
    const rows = await this.prisma.barbellComplex.findMany({
      where: { userId: this.userId },
      orderBy: { name: 'asc' },
    });
    return rows.map(toBarbellComplex);
  }

  /**
   * Under the lifter's group-name lock, refused when a saved group has the name, ignoring case
   * (#1813); another complex with it is refused by the `(userId, lower(name))` index.
   */
  async create(input: CreateBarbellComplexInput): Promise<BarbellComplex> {
    try {
      const row = await withGroupNameLock(this.prisma, this.userId, 'barbell_complex.create', async (tx) => {
        if (await isGroupNameHeld(tx, 'saved_group', this.userId, input.name)) {
          throw new SavedGroupConflictError(input.name);
        }
        return tx.barbellComplex.create({
          data: {
            userId: this.userId,
            name: input.name,
            components: toJson(input.components),
            ...intervalColumns(input.interval),
            trainingMax: input.trainingMax,
          },
        });
      });
      return toBarbellComplex(row);
    } catch (e) {
      throw translateWriteError(e, '', input.name);
    }
  }

  async update(id: string, patch: UpdateBarbellComplexPatch): Promise<BarbellComplex> {
    // The PK is `id` alone, so guard on userId, as PrismaLiftModificationRepository does.
    const owned = await this.prisma.barbellComplex.findFirst({ where: { id, userId: this.userId } });
    if (!owned) throw new BarbellComplexNotFoundError(id);
    const data = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.components !== undefined ? { components: toJson(patch.components) } : {}),
      ...(patch.interval !== undefined ? intervalColumns(patch.interval) : {}),
      ...(patch.trainingMax !== undefined ? { trainingMax: patch.trainingMax } : {}),
    };
    const { name } = patch;
    try {
      // A rename takes the group-name lock, as a create does (#1813).
      const row =
        name === undefined || name === owned.name
          ? await this.prisma.barbellComplex.update({ where: { id }, data })
          : await withGroupNameLock(this.prisma, this.userId, 'barbell_complex.rename', async (tx) => {
              if (await isGroupNameHeld(tx, 'saved_group', this.userId, name)) {
                throw new SavedGroupConflictError(name);
              }
              return tx.barbellComplex.update({ where: { id }, data });
            });
      return toBarbellComplex(row);
    } catch (e) {
      throw translateWriteError(e, id, patch.name ?? owned.name);
    }
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.barbellComplex.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new BarbellComplexNotFoundError(id);
  }
}

/** A row can go between the ownership read and the write, so P2025 is the documented not found. */
function translateWriteError(e: unknown, id: string, name: string): unknown {
  if (e instanceof PrismaClientKnownRequestError) {
    if (e.code === 'P2002') return new BarbellComplexConflictError(name);
    if (e.code === 'P2025') return new BarbellComplexNotFoundError(id);
  }
  return e;
}

/** Only the two fields, in order, whatever else the caller's objects carry. */
function toJson(components: readonly ComplexComponent[]): Prisma.InputJsonValue {
  return components.map(({ lift, reps }) => ({ lift, reps }));
}

function toBarbellComplex(row: BarbellComplexRow): BarbellComplex {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    // Written only through `toJson`, under the DTO's checks.
    components: row.components as unknown as ComplexComponent[],
    // The check constraint keeps the three columns set or null together.
    interval: complexIntervalOf(row),
    trainingMax: row.trainingMax,
    createdAt: row.createdAt,
  };
}

/** The timing as its three columns, all null for none. */
function intervalColumns(
  interval: ComplexInterval | null,
): Pick<BarbellComplexRow, 'workSeconds' | 'restSeconds' | 'rounds'> {
  if (interval === null) return { workSeconds: null, restSeconds: null, rounds: null };
  const { workSeconds, restSeconds, rounds } = interval;
  return { workSeconds, restSeconds, rounds };
}
