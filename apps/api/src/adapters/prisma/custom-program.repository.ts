import { Prisma } from '@prisma/client';
import { CustomProgramResponse, CustomProgramSummaryResponse, LastSetPlan } from '@lifting-logbook/types';
import {
  LAST_SET_FIELDS,
  formatGroupTiming,
  knownProgramFromSpec,
  programWorkoutKeys,
  withLengthWeeks,
  type KnownProgram,
} from '@lifting-logbook/core';
import { PrismaExecutor, runInteractive } from './prisma-tx.util';
import { InvalidRequestError, RecordNotFoundError } from '../../ports/errors';
import {
  CreateCustomProgramInput,
  ICustomProgramRepository,
  UpdateCustomProgramPatch,
} from '../../ports/ICustomProgramRepository';
import {
  StoredColumns,
  StoredSpecRow,
  assertGroupsHaveMembers,
  assertOneWarmUpBasis,
  programWarmUpBasis,
  assertLengthCoversBlock,
  readStoredGroupTiming,
  readStoredLastSet,
  specKey,
  storedRow,
  toSpecRow,
} from '../../custom-programs/custom-program-rows';

/**
 * Refuses a length or spec change that would leave a logged or skipped workout of the program's
 * current macrocycle past its new end, where every workout endpoint would then return 400 for it
 * (#1552). Without a current macrocycle, nothing is at stake.
 */
async function assertKeepsCurrentWorkouts(
  tx: PrismaExecutor,
  userId: string,
  program: string,
  workoutCount: number,
): Promise<void> {
  const dashboard = await tx.macrocycleDashboard.findUnique({
    where: { userId_program: { userId, program } },
    select: { macrocycleNum: true },
  });
  if (!dashboard) return;
  const where = { userId, program, macrocycleNum: dashboard.macrocycleNum, workoutNum: { gt: workoutCount } };
  // One after the other: an interactive transaction runs on one connection.
  const logged = await tx.liftRecord.findFirst({ where, orderBy: { workoutNum: 'desc' }, select: { workoutNum: true } });
  const skipped = await tx.workoutSkipOverride.findFirst({
    where,
    orderBy: { workoutNum: 'desc' },
    select: { workoutNum: true },
  });
  const last = Math.max(logged?.workoutNum ?? 0, skipped?.workoutNum ?? 0);
  if (last > 0) {
    throw new InvalidRequestError(
      `This change ends the current macrocycle at workout ${workoutCount}, but workout ${last} is already logged or skipped.`,
    );
  }
}

/**
 * A last-set plan as the `lastSet` JSON column stores it (#1740): each of the plan's fields
 * (`LAST_SET_FIELDS`) it sets, so a field added to the plan is stored with no change here. No plan
 * is `Prisma.DbNull`, as a JSON column takes no plain `null`.
 */
export function lastSetJson(plan: LastSetPlan | null): Prisma.InputJsonObject | typeof Prisma.DbNull {
  if (plan === null) return Prisma.DbNull;
  return Object.fromEntries(LAST_SET_FIELDS.flatMap((field) => (plan[field] === undefined ? [] : [[field, plan[field]]])));
}

/** A stored row as Prisma writes it: its plan as {@link lastSetJson}, its group timing as text (#2064). */
const prismaRow = (row: StoredSpecRow) => ({
  ...row,
  lastSet: lastSetJson(row.lastSet),
  groupTiming: row.groupTiming && formatGroupTiming(row.groupTiming),
});

export class PrismaCustomProgramRepository implements ICustomProgramRepository {
  constructor(
    private readonly prisma: PrismaExecutor,
    private readonly userId: string,
  ) {}

  async list(): Promise<CustomProgramSummaryResponse[]> {
    const rows = await this.prisma.customProgram.findMany({
      where: { userId: this.userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      baseTemplate: r.baseTemplate,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /**
   * Every custom program as `segmentLiftHistory` matches a file against it, named so a
   * `Program` cell can name it (#1172, #1253). In the order {@link list} gives, with each
   * program's specs in one total order (week, day, slot, then id, since `order` repeats
   * across days): the first spec for a lift sets its set order, so a read that left ties to
   * the database could match differently from one request to the next.
   */
  async listKnownPrograms(): Promise<KnownProgram[]> {
    const rows = await this.prisma.customProgram.findMany({
      where: { userId: this.userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        lengthWeeks: true,
        specs: {
          select: { week: true, offset: true, lift: true, wtDecrementPct: true, ascending: true },
          orderBy: [{ week: 'asc' }, { offset: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        },
      },
    });
    // The program's length rides on its rows, as `getProgramSpec` returns them (#1552).
    return rows.map((r) => ({
      ...knownProgramFromSpec(r.id, withLengthWeeks(r.specs, r.lengthWeeks)),
      name: r.name,
    }));
  }

  async get(id: string): Promise<CustomProgramResponse> {
    const row = await this.prisma.customProgram.findFirst({
      where: { id, userId: this.userId },
      include: { specs: { orderBy: [{ week: 'asc' }, { order: 'asc' }] } },
    });
    if (!row) throw new RecordNotFoundError(`Custom program ${id} not found`);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      baseTemplate: row.baseTemplate,
      lengthWeeks: row.lengthWeeks,
      createdAt: row.createdAt.toISOString(),
      specs: row.specs.map(toSpecRow),
    };
  }

  async exists(id: string): Promise<boolean> {
    const row = await this.prisma.customProgram.findFirst({ where: { id, userId: this.userId }, select: { id: true } });
    return row !== null;
  }

  async create(data: CreateCustomProgramInput): Promise<CustomProgramResponse> {
    assertLengthCoversBlock(data.lengthWeeks ?? null, data.specs);
    const specs = data.specs.map((s) => storedRow(s));
    assertGroupsHaveMembers(specs);
    assertOneWarmUpBasis(specs);
    const row = await this.prisma.customProgram.create({
      data: {
        userId: this.userId,
        name: data.name,
        description: data.description ?? null,
        baseTemplate: data.baseTemplate ?? null,
        lengthWeeks: data.lengthWeeks ?? null,
        specs: {
          create: specs.map(prismaRow),
        },
      },
      include: { specs: { orderBy: [{ week: 'asc' }, { order: 'asc' }] } },
    });
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      baseTemplate: row.baseTemplate,
      lengthWeeks: row.lengthWeeks,
      createdAt: row.createdAt.toISOString(),
      specs: row.specs.map(toSpecRow),
    };
  }

  async update(
    id: string,
    data: UpdateCustomProgramPatch,
  ): Promise<CustomProgramResponse> {
    const specPayload = (stored: Map<string, StoredColumns>) => {
      if (data.specs === undefined) return undefined;
      const basis = programWarmUpBasis(stored.values());
      const rows = data.specs.map((s) => storedRow(s, stored.get(specKey(s)), basis));
      assertGroupsHaveMembers(rows);
      assertOneWarmUpBasis(rows);
      return { deleteMany: {}, create: rows.map(prismaRow) };
    };

    const row = await runInteractive(this.prisma, async (tx) => {
      const existing = await tx.customProgram.findFirst({
        where: { id, userId: this.userId },
      });
      if (!existing) throw new RecordNotFoundError(`Custom program ${id} not found`);
      if (data.lengthWeeks !== undefined || data.specs !== undefined) {
        const lengthWeeks = data.lengthWeeks !== undefined ? data.lengthWeeks : existing.lengthWeeks;
        const keys =
          data.specs ??
          (await tx.customProgramSpec.findMany({ where: { programId: id }, select: { week: true, offset: true } }));
        assertLengthCoversBlock(lengthWeeks, keys);
        const workoutCount = programWorkoutKeys(id, withLengthWeeks(keys, lengthWeeks)).length;
        await assertKeepsCurrentWorkouts(tx, this.userId, id, workoutCount);
      }
      const storedSpecs = data.specs === undefined
        ? []
        : await tx.customProgramSpec.findMany({
            where: { programId: id },
            select: {
              id: true,
              programId: true,
              week: true,
              offset: true,
              lift: true,
              order: true,
              progression: true,
              repsLow: true,
              loadPct: true,
              holdsMax: true,
              group: true,
              groupTiming: true,
              lastSet: true,
              modifications: true,
              ascending: true,
              setReps: true,
              warmUpBasis: true,
            },
          });
      const stored = new Map(
        storedSpecs.map((s) => [
          specKey(s),
          {
            progression: s.progression,
            repsLow: s.repsLow,
            loadPct: s.loadPct,
            holdsMax: s.holdsMax,
            group: s.group,
            groupTiming: readStoredGroupTiming(s),
            lastSet: readStoredLastSet(s),
            modifications: s.modifications,
            ascending: s.ascending,
            setReps: s.setReps,
            warmUpBasis: s.warmUpBasis,
          },
        ]),
      );
      const specs = specPayload(stored);
      return tx.customProgram.update({
        where: { id },
        data: {
          ...(data.name !== undefined && { name: data.name }),
          ...(data.description !== undefined && { description: data.description ?? null }),
          ...(data.lengthWeeks !== undefined && { lengthWeeks: data.lengthWeeks }),
          ...(specs !== undefined && { specs }),
        },
        include: { specs: { orderBy: [{ week: 'asc' }, { order: 'asc' }] } },
      });
    });

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      baseTemplate: row.baseTemplate,
      lengthWeeks: row.lengthWeeks,
      createdAt: row.createdAt.toISOString(),
      specs: row.specs.map(toSpecRow),
    };
  }

  async delete(id: string): Promise<void> {
    const result = await this.prisma.customProgram.deleteMany({
      where: { id, userId: this.userId },
    });
    if (result.count === 0) throw new RecordNotFoundError(`Custom program ${id} not found`);
  }
}
