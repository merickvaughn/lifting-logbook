import { Prisma, PrismaClient } from '@prisma/client';
// Prisma 5.x — error classes moved off the Prisma namespace
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import {
  LiftRecord,
  NotedSet,
  SetSlot,
  complexColumns,
  liftSpellings,
  parseLiftRecordId,
  parseLiftRecordNaturalKey,
  withComplex,
  withHoldsMax,
  withOverTime,
  amountsForModifications,
  withModificationAmounts,
  withModifications,
  withPlannedWeight,
  withLoggedBodyWeight,
  withOccurrence,
  withSetStructure,
} from '@lifting-logbook/core';
import type { SetStage } from '@lifting-logbook/types';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { PrismaExecutor, runInteractive } from './prisma-tx.util';
import {
  DateRange,
  ILiftRecordRepository,
  LastSessionsBefore,
  LiftRecordUpdates,
  LoggedSetCount,
  latestWorkoutByLift,
  setsByLift,
  workoutSetsCollide,
  workoutSetsCollideError,
} from '../../ports/ILiftRecordRepository';

const tracer = trace.getTracer('prisma-lift-record-repository');

export class PrismaLiftRecordRepository implements ILiftRecordRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getLiftRecords(program: string, macrocycleNum: number, workoutNum?: number): Promise<LiftRecord[]> {
    const rows = await this.prisma.liftRecord.findMany({
      where: { userId: this.userId, program, macrocycleNum, ...(workoutNum === undefined ? {} : { workoutNum }) },
    });
    return rows.map(rowToLiftRecord);
  }

  async getAllLiftRecords(program: string): Promise<LiftRecord[]> {
    // Ordered, so same-day sets keep their order between loads: History sorts only by date.
    const rows = await this.prisma.liftRecord.findMany({
      where: { userId: this.userId, program },
      orderBy: [{ macrocycleNum: 'asc' }, { workoutNum: 'asc' }, { occurrence: 'asc' }, { setNum: 'asc' }],
    });
    return rows.map(rowToLiftRecord);
  }

  async getLoggedWorkoutNums(program: string, macrocycleNum: number): Promise<Set<number>> {
    // `groupBy`, not `findMany({ distinct })`: without the `nativeDistinct`
    // preview feature Prisma implements `distinct` in the query engine (fetch
    // every matching row, dedupe in memory), which is the round-trip this method
    // exists to avoid. `groupBy` emits SQL `GROUP BY` and is served index-only by
    // `@@index([userId, program, macrocycleNum, workoutNum])`.
    const rows = await this.prisma.liftRecord.groupBy({
      by: ['workoutNum'],
      where: { userId: this.userId, program, macrocycleNum },
    });
    return new Set(rows.map((r) => r.workoutNum));
  }

  async getLoggedSetCounts(program: string, macrocycleNum: number): Promise<LoggedSetCount[]> {
    // Grouped in SQL like getLoggedWorkoutNums, not one row per set. `complex` and `complexRound`
    // are grouped by value, then folded to whether the set is in a complex by the workout page's
    // rule (workouts.controller.ts), and the rows that fold together are summed.
    const rows = await this.prisma.liftRecord.groupBy({
      by: ['workoutNum', 'lift', 'occurrence', 'complex', 'complexRound'],
      where: { userId: this.userId, program, macrocycleNum },
      _count: { _all: true },
      _min: { date: true },
    });
    const counts = new Map<string, LoggedSetCount>();
    for (const r of rows) {
      const inComplex = Boolean(r.complex) && r.complexRound !== null;
      const key = JSON.stringify([r.workoutNum, r.lift, r.occurrence, inComplex]);
      const firstDate = r._min.date;
      // Typed nullable, but the column isn't and a group has a row.
      if (!firstDate) continue;
      const count = counts.get(key);
      if (count) {
        count.sets += r._count._all;
        if (firstDate < count.firstDate) count.firstDate = firstDate;
      } else {
        const { workoutNum, lift, occurrence } = r;
        counts.set(key, { workoutNum, lift, occurrence, inComplex, sets: r._count._all, firstDate });
      }
    }
    return [...counts.values()];
  }

  async countLiftRecords(program: string, macrocycleNum: number): Promise<number> {
    return this.prisma.liftRecord.count({ where: { userId: this.userId, program, macrocycleNum } });
  }

  async getLastSessions(
    program: string,
    macrocycleNum: number,
    lifts: readonly string[],
    { workoutNum, through }: LastSessionsBefore,
  ): Promise<Map<string, LiftRecord[]>> {
    if (lifts.length === 0) return new Map();
    const where = {
      userId: this.userId,
      program,
      macrocycleNum,
      workoutNum: { not: workoutNum },
      occurrence: 0,
      // A complex's sets are planned by the complex, not by the lift's last session (#1494).
      complex: null,
      date: { lte: through },
    };
    // The lifts' sessions first, one row per stored spelling, workout and date: grouped in SQL,
    // so no set is returned until the latest session is known.
    const sessions = await this.prisma.liftRecord.groupBy({
      by: ['lift', 'workoutNum', 'date'],
      where: { ...where, lift: { in: [...new Set(lifts.flatMap(liftSpellings))] } },
    });
    const latest = latestWorkoutByLift(sessions);
    if (latest.size === 0) return new Map();
    const rows = await this.prisma.liftRecord.findMany({
      where: {
        ...where,
        OR: [...latest].map(([id, latestNum]) => ({ workoutNum: latestNum, lift: { in: [...liftSpellings(id)] } })),
      },
    });
    return setsByLift(rows.map(rowToLiftRecord));
  }

  async getRecordsForLifts(lifts: readonly string[], through: Date, from?: Date): Promise<LiftRecord[]> {
    if (lifts.length === 0) return [];
    const rows = await this.prisma.liftRecord.findMany({
      where: {
        userId: this.userId,
        lift: { in: [...new Set(lifts.flatMap(liftSpellings))] },
        date: { lte: through, ...(from ? { gte: from } : {}) },
      },
    });
    return rows.map(rowToLiftRecord);
  }

  async getNotedSets(lifts: readonly string[]): Promise<NotedSet[]> {
    if (lifts.length === 0) return [];
    return this.prisma.liftRecord.findMany({
      where: {
        userId: this.userId,
        lift: { in: [...new Set(lifts.flatMap(liftSpellings))] },
        notes: { not: '' },
      },
      select: { date: true, lift: true, notes: true },
    });
  }

  async getRecordedPrograms(): Promise<string[]> {
    // Grouped in SQL over the unique index's `(userId, program)` prefix: it returns no sets, but
    // scans one index entry per stored set the user holds, in every program.
    const rows = await this.prisma.liftRecord.groupBy({ by: ['program'], where: { userId: this.userId } });
    return rows.map((r) => r.program);
  }

  async getLoggedLifts(program: string): Promise<string[]> {
    // Grouped in SQL over the unique index's `(userId, program)` prefix: it returns no sets, but
    // scans one index entry per stored set in the program.
    const rows = await this.prisma.liftRecord.groupBy({ by: ['lift'], where: { userId: this.userId, program } });
    return rows.map((r) => r.lift);
  }

  async getProgramRecordsForLifts(program: string, lifts: readonly string[]): Promise<LiftRecord[]> {
    if (lifts.length === 0) return [];
    const rows = await this.prisma.liftRecord.findMany({
      where: { userId: this.userId, program, lift: { in: [...new Set(lifts)] } },
      // Only what the missing-training-max list reads; a lift with no max can hold years of sets.
      select: {
        program: true,
        macrocycleNum: true,
        workoutNum: true,
        date: true,
        lift: true,
        occurrence: true,
        setNum: true,
        weight: true,
        reps: true,
        modifications: true,
        modificationAmounts: true,
        complex: true,
      },
    });
    return rows.map((r) => rowToLiftRecord({ ...r, notes: '' }));
  }

  async appendLiftRecords(program: string, records: LiftRecord[], options?: { imported?: boolean }): Promise<number> {
    // An imported set has no save time (#2652); any other gets the column's default, now.
    const savedAt = options?.imported ? { createdAt: null } : {};
    const { count } = await this.prisma.liftRecord.createMany({
      data: records.map((r) => ({
        userId: this.userId,
        program,
        macrocycleNum: r.macrocycleNum,
        workoutNum: r.workoutNum,
        date: r.date,
        lift: r.lift,
        occurrence: r.occurrence ?? 0,
        setNum: r.setNum,
        weight: r.weight,
        reps: r.reps,
        notes: r.notes,
        modifications: r.modifications ?? [],
        modificationAmounts: r.modificationAmounts ?? {},
        ...complexColumns(r),
        holdsMax: r.holdsMax ?? false,
        overTime: r.overTime ?? false,
        ...withPlannedWeight(r.plannedWeight),
        ...withLoggedBodyWeight(r.loggedBodyWeight),
        ...setStructureData(r),
        ...savedAt,
      })),
      skipDuplicates: true,
    });
    return count;
  }

  async findStoredSets(slots: readonly SetSlot[]): Promise<LiftRecord[]> {
    // One condition per date, naming every spelling of every lift on it, so the lookup stays on
    // the (userId, lift, date) index. A 5,000-row file spans a few hundred dates at most.
    const liftsByDate = new Map<number, Set<string>>();
    for (const { date, lift } of slots) {
      const lifts = liftsByDate.get(date.getTime()) ?? new Set<string>();
      for (const spelling of liftSpellings(lift)) lifts.add(spelling);
      liftsByDate.set(date.getTime(), lifts);
    }
    if (liftsByDate.size === 0) return [];
    // Each date binds one parameter for itself and one per spelling, so chunks are cut by a
    // running count, well under Postgres's bound-parameter limit (32,767).
    const MAX_PARAMS = 10_000;
    const chunks: Array<Array<[number, Set<string>]>> = [[]];
    let params = 0;
    for (const entry of liftsByDate) {
      const cost = 1 + entry[1].size;
      if (params + cost > MAX_PARAMS && (chunks[chunks.length - 1]?.length ?? 0) > 0) {
        chunks.push([]);
        params = 0;
      }
      chunks[chunks.length - 1]?.push(entry);
      params += cost;
    }
    const records: LiftRecord[] = [];
    // Sequential: every query shares the request's one transaction connection.
    for (const chunk of chunks) {
      const rows = await this.prisma.liftRecord.findMany({
        where: {
          userId: this.userId,
          OR: chunk.map(([time, lifts]) => ({ date: new Date(time), lift: { in: [...lifts] } })),
        },
      });
      records.push(...rows.map(rowToLiftRecord));
    }
    return records;
  }

  async updateLiftRecord(
    program: string,
    id: string,
    updates: LiftRecordUpdates,
    check?: (stored: LiftRecord) => Promise<void>,
  ): Promise<LiftRecord | null> {
    const parsed = parseLiftRecordId(program, id);
    if (!parsed) return null;
    const where = {
      userId_program_macrocycleNum_workoutNum_date_lift_occurrence_setNum: {
        userId: this.userId,
        program,
        ...parsed,
        occurrence: parsed.occurrence ?? 0,
      },
    };
    const data = updateData(updates);

    // Replacing the modifications drops the amounts of any it removes, which takes the stored set (#2156).
    const dropsAmounts = updates.modifications !== undefined && updates.modificationAmounts === undefined;
    if (!check && !dropsAmounts) {
      try {
        return rowToLiftRecord(await this.prisma.liftRecord.update({ where, data }));
      } catch (e) {
        if (e instanceof PrismaClientKnownRequestError && e.code === 'P2025') {
          return null;
        }
        throw e;
      }
    }

    // The check reads the row locked, so an overlapping update waits for this one's transaction
    // and then checks against what it wrote (#1779). In a request that is the RLS transaction.
    return runInteractive(this.prisma, async (tx) => {
      const found = await tx.liftRecord.findUnique({ where, select: { id: true } });
      if (!found) return null;
      const stored = await this.lockRecord(tx, found.id);
      if (!stored) return null;
      await check?.(stored);
      // Replacing the modifications drops the amounts of any it removes (#2156).
      const kept =
        updates.modifications !== undefined && updates.modificationAmounts === undefined
          ? { modificationAmounts: amountsForModifications(stored.modificationAmounts, updates.modifications) ?? {} }
          : {};
      return rowToLiftRecord(await tx.liftRecord.update({ where: { id: found.id }, data: { ...data, ...kept } }));
    });
  }

  /** Locks the set with row id `id` until the transaction ends, and reads it once locked. */
  private lockRecord(tx: PrismaExecutor, id: string): Promise<LiftRecord | null> {
    // Raw SQL isn't auto-traced (ADR-024), hence the manual span. The userId guard keeps the lock
    // to the caller's own row wherever RLS is not in force.
    return tracer.startActiveSpan('lift_record.lock', async (span) => {
      try {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "lift_record" WHERE "id" = ${id} AND "userId" = ${this.userId} FOR UPDATE`;
        span.setAttribute('lock.acquired', locked.length);
        if (locked.length === 0) return null;
        // A new statement, so under READ COMMITTED it reads what the lock waited for.
        const row = await tx.liftRecord.findUnique({ where: { id } });
        return row ? rowToLiftRecord(row) : null;
      } catch (e) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: e instanceof Error ? e.message : String(e) });
        throw e;
      } finally {
        span.end();
      }
    });
  }

  async deleteLiftRecordsByNaturalKeys(program: string, naturalKeys: string[]): Promise<number> {
    if (naturalKeys.length === 0) return 0;
    // ImportBatch.preImage rows persisted before date joined the key (issue
    // #884) still hold pre-#884 4-segment keys, which parseLiftRecordNaturalKey
    // now rejects — undoing one of those older batches would otherwise delete
    // zero rows and report a false "not found" for records that are still
    // there. Fall back to the legacy date-blind parse (and a date-blind OR
    // clause) for exactly the keys the new parser rejects, preserving undo's
    // pre-#884 behavior for pre-#884 data without weakening the current
    // parser's contract for current data.
    const clauses: Array<{
      macrocycleNum: number;
      workoutNum: number;
      date?: Date;
      lift: string;
      occurrence: number;
      setNum: number;
    }> = [];
    for (const k of naturalKeys) {
      const p = parseLiftRecordNaturalKey(k);
      if (p) {
        clauses.push({
          macrocycleNum: p.macrocycleNum,
          workoutNum: p.workoutNum,
          date: p.date,
          lift: p.lift,
          occurrence: p.occurrence ?? 0,
          setNum: p.setNum,
        });
        continue;
      }
      // A legacy key predates `occurrence` (#1027), when every row was occurrence 0.
      const legacy = parseLegacyLiftRecordNaturalKey(k);
      if (legacy) clauses.push({ ...legacy, occurrence: 0 });
    }
    if (clauses.length === 0) return 0;
    const { count } = await this.prisma.liftRecord.deleteMany({
      where: {
        userId: this.userId,
        program,
        OR: clauses,
      },
    });
    return count;
  }

  async moveWorkoutSets(program: string, macrocycleNum: number, workoutNum: number, date: Date): Promise<number> {
    const where = { userId: this.userId, program, macrocycleNum, workoutNum };
    // Checked first so the usual refusal names the cause; a set logged into the workout between
    // the read and the update still fails on the unique key, which says the same.
    const sets = await this.prisma.liftRecord.findMany({ where, select: { lift: true, occurrence: true, setNum: true } });
    if (workoutSetsCollide(sets)) throw workoutSetsCollideError();
    try {
      const { count } = await this.prisma.liftRecord.updateMany({ where, data: { date } });
      return count;
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002') throw workoutSetsCollideError(e);
      throw e;
    }
  }

  async renumberWorkoutSets(program: string, macrocycleNum: number, moves: ReadonlyMap<number, number>): Promise<number> {
    // One update per workout, one after another on the request's connection. No target holds
    // sets and no source is a target, so no update meets another's rows.
    let moved = 0;
    for (const [from, to] of moves) {
      const { count } = await this.prisma.liftRecord.updateMany({
        where: { userId: this.userId, program, macrocycleNum, workoutNum: from },
        data: { workoutNum: to },
      });
      moved += count;
    }
    return moved;
  }

  async getMacrocycleDateRanges(program: string, macrocycleNum?: number): Promise<Map<number, DateRange>> {
    // Grouped in SQL and served by `@@index([userId, program, macrocycleNum])`, so listing a
    // program's macrocycles reads no sets.
    const rows = await this.prisma.liftRecord.groupBy({
      by: ['macrocycleNum'],
      where: { userId: this.userId, program, ...(macrocycleNum === undefined ? {} : { macrocycleNum }) },
      _min: { date: true },
      _max: { date: true },
    });
    const ranges = new Map<number, DateRange>();
    for (const r of rows) {
      if (r._min.date && r._max.date) ranges.set(r.macrocycleNum, { first: r._min.date, last: r._max.date });
    }
    return ranges;
  }
}

/** The stored JSON as an id-to-amount map; anything else (it is written only by this repository) is none. */
export function amountsFromJson(value: unknown): Record<string, number> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter((e): e is [string, number] => typeof e[1] === 'number');
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** The columns an update writes: only the fields it gives. */
function updateData(updates: LiftRecordUpdates): Prisma.LiftRecordUpdateInput {
  return {
    ...(updates.weight !== undefined && { weight: updates.weight }),
    ...(updates.reps !== undefined && { reps: updates.reps }),
    ...(updates.notes !== undefined && { notes: updates.notes }),
    ...(updates.modifications !== undefined && { modifications: updates.modifications }),
    ...(updates.modificationAmounts !== undefined && { modificationAmounts: updates.modificationAmounts }),
    ...(updates.holdsMax !== undefined && { holdsMax: updates.holdsMax }),
    ...(updates.setGroup !== undefined && { setGroup: updates.setGroup }),
    ...(updates.setStyle !== undefined && { setStyle: updates.setStyle }),
    ...(updates.stages !== undefined && { stages: updates.stages ? stagesJson(updates.stages) : Prisma.DbNull }),
  };
}

/** A set's stages as the `stages` JSON column stores them: only the fields a stage has (#1738). */
function stagesJson(stages: readonly SetStage[]): Prisma.InputJsonArray {
  return stages.map(({ weight, reps, restSeconds }) => ({ weight, reps, ...(restSeconds === undefined ? {} : { restSeconds }) }));
}

/**
 * A new row's group and stages (#1738), omitted when it has none so the columns stay null: a JSON
 * column takes `Prisma.DbNull`, not `null`, for no value.
 */
export function setStructureData(r: LiftRecord): { setGroup?: string; setStyle?: string; stages?: Prisma.InputJsonArray } {
  const { setGroup, setStyle, stages } = withSetStructure(r.setGroup, r.setStyle, r.stages);
  return {
    ...(setGroup ? { setGroup } : {}),
    ...(setStyle && stages ? { setStyle, stages: stagesJson(stages) } : {}),
  };
}

// Parses a pre-#884 natural key with no date segment:
// "macrocycleNum:workoutNum:lift:setNum". Exists only so undo still works against
// ImportBatch.preImage rows persisted before date joined the key — see the
// call site in deleteLiftRecordsByNaturalKeys. Returns a date-less clause
// (matches any date for that macrocycle/workout/lift/set), the same date-blind
// behavior undo had before this issue's fix.
function parseLegacyLiftRecordNaturalKey(
  key: string,
): { macrocycleNum: number; workoutNum: number; lift: string; setNum: number } | null {
  const parts = key.split(':');
  if (parts.length < 4) return null;
  const macrocycleNum = parseInt(parts[0] ?? '', 10);
  const workoutNum = parseInt(parts[1] ?? '', 10);
  const setNum = parseInt(parts[parts.length - 1] ?? '', 10);
  const lift = parts.slice(2, parts.length - 1).join(':');
  if (isNaN(macrocycleNum) || isNaN(workoutNum) || isNaN(setNum) || !lift) return null;
  return { macrocycleNum, workoutNum, lift, setNum };
}

export function rowToLiftRecord(row: {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  date: Date;
  lift: string;
  occurrence?: number;
  setNum: number;
  weight: number;
  reps: number;
  notes: string;
  modifications?: string[];
  modificationAmounts?: unknown;
  complex?: string | null;
  complexRound?: number | null;
  holdsMax?: boolean;
  overTime?: boolean;
  plannedWeight?: number | null;
  loggedBodyWeight?: number | null;
  setGroup?: string | null;
  setStyle?: string | null;
  stages?: unknown;
}): LiftRecord {
  return {
    program: row.program,
    macrocycleNum: row.macrocycleNum,
    workoutNum: row.workoutNum,
    date: row.date,
    lift: row.lift,
    // Left absent at 0, as the record type reads it, so a first occurrence's record
    // is the shape it was before occurrences existed (#1027).
    ...withOccurrence(row.occurrence),
    setNum: row.setNum,
    weight: row.weight,
    reps: row.reps,
    notes: row.notes,
    ...withModifications(row.modifications),
    ...withModificationAmounts(amountsFromJson(row.modificationAmounts)),
    ...withComplex(row.complex, row.complexRound),
    ...withHoldsMax(row.holdsMax),
    ...withOverTime(row.overTime),
    ...withPlannedWeight(row.plannedWeight),
    ...withLoggedBodyWeight(row.loggedBodyWeight),
    ...withSetStructure(row.setGroup, row.setStyle, row.stages),
  };
}
