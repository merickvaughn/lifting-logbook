import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { CustomLift, JointAction, LiftClassification, MovementComplexity, MovementTag } from '@lifting-logbook/types';
import {
  CreateCustomLiftInput,
  ICustomLiftRepository,
  UpdateCustomLiftPatch,
} from '../../ports/ICustomLiftRepository';
import { CustomLiftConflictError, CustomLiftNotFoundError } from '../../ports/errors';

interface CustomLiftRow {
  id: string;
  userId: string;
  name: string;
  classification: string;
  patterns: string[];
  jointActions: string[];
  complexity: string;
  isBodyweightComponent: boolean;
  createdAt: Date;
  archivedAt: Date | null;
}

export class PrismaCustomLiftRepository implements ICustomLiftRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(options?: { includeArchived?: boolean }): Promise<CustomLift[]> {
    const rows = await this.prisma.customLift.findMany({
      where: { userId: this.userId, ...(options?.includeArchived ? {} : { archivedAt: null }) },
      orderBy: { name: 'asc' },
    });
    return rows.map((r: CustomLiftRow) => this.toCustomLift(r));
  }

  async create(input: CreateCustomLiftInput): Promise<CustomLift> {
    const data = {
      name: input.name,
      classification: input.classification,
      patterns: input.movementProfile?.patterns ?? [],
      jointActions: input.movementProfile?.jointActions ?? [],
      complexity: input.movementProfile?.complexity ?? 'simple',
      isBodyweightComponent: input.isBodyweightComponent ?? false,
    };
    try {
      // The name is unique per user, archived rows included, so a name an archived lift holds is
      // that lift coming back: restoring it keeps its id, and the history keyed by it (#1137). One
      // statement, which returns the row; P2025 means no archived lift has the name. That answer
      // comes from Prisma, not the database, so the request's transaction carries on, where an
      // insert refused by the unique index would abort it.
      const restored = await this.prisma.customLift.update({
        where: { userId_name: { userId: this.userId, name: input.name }, archivedAt: { not: null } },
        data: { ...data, archivedAt: null },
      });
      return this.toCustomLift(restored);
    } catch (e) {
      if (!(e instanceof PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
    }
    try {
      const row = await this.prisma.customLift.create({ data: { userId: this.userId, ...data } });
      return this.toCustomLift(row);
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new CustomLiftConflictError(input.name);
      }
      throw e;
    }
  }

  async update(id: string, patch: UpdateCustomLiftPatch): Promise<CustomLift> {
    if (patch.name !== undefined) {
      // A deleted lift keeps its name (#1137), and the unique index still holds it, so say so
      // rather than report a lift the lifter can't see in any list (#1293).
      const archived = await this.prisma.customLift.findFirst({
        where: { userId: this.userId, name: patch.name, archivedAt: { not: null }, NOT: { id } },
        select: { id: true },
      });
      if (archived) throw new CustomLiftConflictError(patch.name, { archived: true });
    }
    const data = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.classification !== undefined ? { classification: patch.classification } : {}),
      ...(patch.movementProfile !== undefined
        ? {
            patterns: patch.movementProfile.patterns,
            jointActions: patch.movementProfile.jointActions,
            complexity: patch.movementProfile.complexity,
          }
        : {}),
      ...(patch.isBodyweightComponent !== undefined
        ? { isBodyweightComponent: patch.isBodyweightComponent }
        : {}),
    };
    try {
      // The PK is `id` alone, so the write is scoped to the user's live lift in the same statement:
      // another user's lift, an absent one and an archived one all answer P2025, the documented
      // 404. A delete landing just before the write is then a 404 too, not an edit of the archived row.
      const row = await this.prisma.customLift.update({
        where: { id, userId: this.userId, archivedAt: null },
        data,
      });
      return this.toCustomLift(row);
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002' && patch.name !== undefined) {
        throw new CustomLiftConflictError(patch.name);
      }
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new CustomLiftNotFoundError(id);
      }
      throw e;
    }
  }

  async delete(id: string): Promise<void> {
    // The write is scoped to userId, so it needs no prior ownership read: an absent row and
    // another user's row both come back as count 0. updateMany reports a row gone since the
    // request began as count 0 rather than raising P2025, so a lost race is the documented 404
    // and not an unhandled 500. An already archived lift counts as gone, so a double-tapped
    // delete 404s as before (#1137).
    const { count } = await this.prisma.customLift.updateMany({
      where: { id, userId: this.userId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) {
      throw new CustomLiftNotFoundError(id);
    }
  }

  private toCustomLift(row: CustomLiftRow): CustomLift {
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      classification: row.classification as LiftClassification,
      movementProfile: {
        patterns: row.patterns as MovementTag[],
        jointActions: row.jointActions as JointAction[],
        complexity: row.complexity as MovementComplexity,
      },
      isBodyweightComponent: row.isBodyweightComponent,
      isCustom: true,
      createdAt: row.createdAt,
      ...(row.archivedAt ? { archivedAt: row.archivedAt } : {}),
    };
  }
}
