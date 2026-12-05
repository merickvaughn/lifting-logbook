import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  CustomProgramResponse,
  CustomProgramSummaryResponse,
  CustomProgramSpecRow,
  isLiftProgressionType,
  WEEK_TYPES,
  type WeekType,
} from '@lifting-logbook/types';
import {
  baseSpecMesocycleWeeks,
  knownProgramFromSpec,
  programWorkoutKeys,
  withLengthWeeks,
  type KnownProgram,
} from '@lifting-logbook/core';
import { PrismaExecutor, runInteractive } from '../adapters/prisma/prisma-tx.util';

type ProgressionColumns = { progression: string | null; repsLow: number | null; modifications: string[] };
type StoredColumns = ProgressionColumns & { loadPct: number | null; holdsMax: boolean | null };

/** The create and update DTOs accept only `WEEK_TYPES`, so a stored value is one of them. */
const isWeekType = (v: string | null): v is WeekType =>
  v !== null && (WEEK_TYPES as readonly string[]).includes(v);

/** The natural key of a spec row, `@@unique([programId, week, offset, lift, order])`. */
const specKey = (s: { week: number; offset: number; lift: string; order: number }): string =>
  `${s.week}|${s.offset}|${s.lift}|${s.order}`;

/**
 * The progression columns as written (#1210). A field the row leaves out keeps the stored
 * row's value, and null clears it, so a client that predates the fields (an older web bundle,
 * during a deploy) can't undo the `amrap_gated` backfill. With no stored row, a field left
 * out is stored as null. A kept `repsLow` the row's new `reps` falls below is cleared, since
 * the bottom of a range can't be above its top; a sent one the DTO has already checked.
 */
function progressionColumns(s: CustomProgramSpecRow, stored?: ProgressionColumns): ProgressionColumns {
  const keptRepsLow = stored?.repsLow ?? null;
  return {
    progression: s.progression === undefined ? stored?.progression ?? null : s.progression,
    modifications: s.modifications ?? stored?.modifications ?? [],
    repsLow:
      s.repsLow !== undefined ? s.repsLow : keptRepsLow !== null && keptRepsLow <= s.reps ? keptRepsLow : null,
  };
}

/**
 * The load percentage as written (#1526): like the progression columns, a row that leaves it out
 * keeps the stored row's value and null clears it, so a client that predates the field can't
 * reset every row to the whole max. With no stored row, left out is null.
 */
function loadPctColumn(s: CustomProgramSpecRow, stored?: StoredColumns): number | null {
  return s.loadPct === undefined ? stored?.loadPct ?? null : s.loadPct;
}

/**
 * Whether the row holds the max (#1527), kept and cleared the way {@link loadPctColumn} is. Stored
 * as true or null, so false and null are one stored meaning, "moves the max".
 */
function holdsMaxColumn(s: CustomProgramSpecRow, stored?: StoredColumns): true | null {
  const value = s.holdsMax === undefined ? stored?.holdsMax : s.holdsMax;
  return value === true ? true : null;
}

/**
 * A set length shorter than the block would be ignored (the block always runs whole), so it is
 * refused rather than stored and silently overridden (#1552).
 */
function assertLengthCoversBlock(lengthWeeks: number | null, specs: ReadonlyArray<{ week: number }>): void {
  const block = baseSpecMesocycleWeeks(specs);
  if (lengthWeeks !== null && lengthWeeks < block) {
    throw new BadRequestException(
      `Macrocycle length ${lengthWeeks} is shorter than the program's ${block}-week block.`,
    );
  }
}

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
    throw new BadRequestException(
      `This change ends the current macrocycle at workout ${workoutCount}, but workout ${last} is already logged or skipped.`,
    );
  }
}

function toSpecRow(s: {
  week: number;
  offset: number;
  lift: string;
  increment: number;
  order: number;
  sets: number;
  reps: number;
  amrap: boolean;
  warmUpPct: string;
  wtDecrementPct: number;
  activation: string;
  weekType: string | null;
  progression: string | null;
  repsLow: number | null;
  loadPct: number | null;
  holdsMax: boolean | null;
  modifications: string[];
}): CustomProgramSpecRow {
  return {
    week: s.week,
    offset: s.offset,
    lift: s.lift,
    increment: s.increment,
    order: s.order,
    sets: s.sets,
    reps: s.reps,
    amrap: s.amrap,
    warmUpPct: s.warmUpPct,
    wtDecrementPct: s.wtDecrementPct,
    activation: s.activation,
    ...(isWeekType(s.weekType) && { weekType: s.weekType }),
    ...(isLiftProgressionType(s.progression) && { progression: s.progression }),
    ...(s.repsLow !== null && { repsLow: s.repsLow }),
    ...(s.loadPct !== null && { loadPct: s.loadPct }),
    ...(s.holdsMax === true && { holdsMax: true }),
    ...(s.modifications.length > 0 && { modifications: s.modifications }),
  };
}

export class CustomProgramsRepository {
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
          select: { week: true, offset: true, lift: true, wtDecrementPct: true },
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
    if (!row) throw new NotFoundException(`Custom program ${id} not found`);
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

  async create(data: {
    name: string;
    description?: string;
    baseTemplate?: string;
    lengthWeeks?: number | null;
    specs: CustomProgramSpecRow[];
  }): Promise<CustomProgramResponse> {
    assertLengthCoversBlock(data.lengthWeeks ?? null, data.specs);
    const row = await this.prisma.customProgram.create({
      data: {
        userId: this.userId,
        name: data.name,
        description: data.description ?? null,
        baseTemplate: data.baseTemplate ?? null,
        lengthWeeks: data.lengthWeeks ?? null,
        specs: {
          create: data.specs.map((s) => ({
            week: s.week,
            offset: s.offset,
            lift: s.lift,
            increment: s.increment,
            order: s.order,
            sets: s.sets,
            reps: s.reps,
            amrap: s.amrap,
            warmUpPct: s.warmUpPct,
            wtDecrementPct: s.wtDecrementPct,
            activation: s.activation,
            weekType: s.weekType ?? null,
            loadPct: loadPctColumn(s),
            holdsMax: holdsMaxColumn(s),
            ...progressionColumns(s),
          })),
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
    data: { name?: string; description?: string; lengthWeeks?: number | null; specs?: CustomProgramSpecRow[] },
  ): Promise<CustomProgramResponse> {
    const specPayload = (stored: Map<string, StoredColumns>) => data.specs !== undefined
      ? {
          deleteMany: {},
          create: data.specs.map((s) => ({
            week: s.week,
            offset: s.offset,
            lift: s.lift,
            increment: s.increment,
            order: s.order,
            sets: s.sets,
            reps: s.reps,
            amrap: s.amrap,
            warmUpPct: s.warmUpPct,
            wtDecrementPct: s.wtDecrementPct,
            activation: s.activation,
            weekType: s.weekType ?? null,
            loadPct: loadPctColumn(s, stored.get(specKey(s))),
            holdsMax: holdsMaxColumn(s, stored.get(specKey(s))),
            ...progressionColumns(s, stored.get(specKey(s))),
          })),
        }
      : undefined;

    const row = await runInteractive(this.prisma, async (tx) => {
      const existing = await tx.customProgram.findFirst({
        where: { id, userId: this.userId },
      });
      if (!existing) throw new NotFoundException(`Custom program ${id} not found`);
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
              week: true,
              offset: true,
              lift: true,
              order: true,
              progression: true,
              repsLow: true,
              loadPct: true,
              holdsMax: true,
              modifications: true,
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
            modifications: s.modifications,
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
    if (result.count === 0) throw new NotFoundException(`Custom program ${id} not found`);
  }
}
