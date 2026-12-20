import { PrismaClient } from '@prisma/client';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { parseIsoDate, replacedSides, toIsoDate } from '@lifting-logbook/core';
import { BodyFatMethod, BodyMeasurementSide, BodyMeasurementUnit } from '@lifting-logbook/types';
import {
  BodyMeasurementEntry,
  BodyMeasurementInput,
  IBodyMeasurementRepository,
  methodColumn,
} from '../../ports/IBodyMeasurementRepository';
import { canStartTransaction, runBatch } from './prisma-tx.util';

const tracer = trace.getTracer('prisma-body-measurement-repository');

type Row = { date: Date; kind: string; side: string; value: number; unit: string; method: string };

// The column's CHECK holds side, unit and method to the catalog's values (#1865, #2071).
const toEntry = (row: Row): BodyMeasurementEntry => ({
  date: row.date,
  kind: row.kind,
  side: row.side as BodyMeasurementSide,
  value: row.value,
  unit: row.unit as BodyMeasurementUnit,
  ...(row.method !== 'none' && { method: row.method as BodyFatMethod }),
});

export class PrismaBodyMeasurementRepository implements IBodyMeasurementRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async listMeasurements(
    filter: { from?: string; to?: string; kind?: string; kinds?: readonly string[]; excludeKind?: string } = {},
  ): Promise<BodyMeasurementEntry[]> {
    const rows = await this.prisma.bodyMeasurement.findMany({
      where: {
        userId: this.userId,
        kind: {
          ...(filter.kind !== undefined && { equals: filter.kind }),
          ...(filter.excludeKind !== undefined && { not: filter.excludeKind }),
          ...(filter.kinds !== undefined && { in: [...filter.kinds] }),
        },
        date: {
          ...(filter.from !== undefined && { gte: parseIsoDate(filter.from) }),
          ...(filter.to !== undefined && { lte: parseIsoDate(filter.to) }),
        },
      },
      orderBy: [{ date: 'asc' }, { kind: 'asc' }, { side: 'asc' }, { method: 'asc' }],
    });
    return rows.map(toEntry);
  }

  /**
   * All or none, on the request's transaction client or in a transaction of their own. The unique
   * key can't hold the one-form-per-limb rule, so each limb written takes a transaction-scoped
   * advisory lock on (lifter, date, kind) before its other form is deleted: two requests writing
   * `none` and `left` for one limb then run one after the other, and the second deletes the
   * first's row. Locks are taken in key order, so two requests can't deadlock on each other.
   */
  async recordMeasurements(date: Date, values: readonly BodyMeasurementInput[]): Promise<void> {
    const { userId } = this;
    const day = toIsoDate(date);
    const lockKeys = [
      ...new Set(values.filter((v) => replacedSides(v.kind, v.side).length > 0).map((v) => `${userId}|${day}|${v.kind}`)),
    ].sort();
    // Raw SQL isn't auto-traced (ADR-024), hence the manual span.
    await tracer.startActiveSpan('body_measurement.record', async (span) => {
      try {
        span.setAttribute('measurement.values', values.length);
        span.setAttribute('lock.requested', lockKeys.length);
        span.setAttribute('lock.in_transaction', !canStartTransaction(this.prisma));
        await runBatch(this.prisma, (db) => [
          ...lockKeys.map((key) => db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`),
          ...values.flatMap(({ kind, side, value, unit, method: entryMethod }) => {
            const others = replacedSides(kind, side);
            const method = methodColumn(entryMethod);
            return [
              ...(others.length > 0 ? [db.bodyMeasurement.deleteMany({ where: { userId, date, kind, side: { in: others } } })] : []),
              db.bodyMeasurement.upsert({
                where: { userId_date_kind_side_method: { userId, date, kind, side, method } },
                create: { userId, date, kind, side, method, value, unit },
                update: { value, unit },
              }),
            ];
          }),
        ]);
      } catch (e) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: e instanceof Error ? e.message : String(e) });
        throw e;
      } finally {
        span.end();
      }
    });
  }

  async deleteMeasurement(date: string, kind: string, side: BodyMeasurementSide, method?: BodyFatMethod): Promise<boolean> {
    const { count } = await this.prisma.bodyMeasurement.deleteMany({
      where: { userId: this.userId, date: parseIsoDate(date), kind, side, method: methodColumn(method) },
    });
    return count > 0;
  }
}
