import { PrismaClient } from '@prisma/client';
import { parseIsoDate } from '@lifting-logbook/core';
import { BodyWeightEntry, WeightUnit } from '@lifting-logbook/types';
import { WEIGHT } from '../../ports/IBodyMeasurementRepository';
import { IBodyWeightRepository } from '../../ports/IBodyWeightRepository';
import { PrismaExecutor, runBatch } from './prisma-tx.util';

type Row = { date: Date; value: number; unit: string };

const toEntry = (row: Row): BodyWeightEntry => ({ date: row.date, weight: row.value, unit: row.unit as WeightUnit });

export class PrismaBodyWeightRepository implements IBodyWeightRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async recordBodyWeight(entry: BodyWeightEntry): Promise<void> {
    await this.upsert(entry);
  }

  /**
   * All or none, on the request's transaction client or in a transaction of their own. Two
   * statements whatever the batch's size: the dates' weigh-ins are deleted, then the batch is
   * inserted. One upsert per entry took a thousand round trips, past the request transaction's
   * 15 s in a loaded run (#2365). `skipDuplicates` keeps a weigh-in another request saved for one
   * of the dates between the two statements, as if that request had come after the batch, rather
   * than failing the batch on the unique key.
   */
  async recordBodyWeights(entries: readonly BodyWeightEntry[]): Promise<void> {
    const { userId } = this;
    await runBatch(this.prisma, (db) => [
      db.bodyMeasurement.deleteMany({
        where: { userId, ...WEIGHT, method: 'none', date: { in: entries.map((entry) => entry.date) } },
      }),
      db.bodyMeasurement.createMany({
        data: entries.map(({ date, weight, unit }) => ({ userId, date, ...WEIGHT, value: weight, unit })),
        skipDuplicates: true,
      }),
    ]);
  }

  private upsert({ date, weight, unit }: BodyWeightEntry, db: PrismaExecutor = this.prisma) {
    return db.bodyMeasurement.upsert({
      where: { userId_date_kind_side_method: { userId: this.userId, date, ...WEIGHT, method: 'none' } },
      create: { userId: this.userId, date, ...WEIGHT, value: weight, unit },
      update: { value: weight, unit },
    });
  }

  async listBodyWeights(range: { from?: string; to?: string } = {}): Promise<BodyWeightEntry[]> {
    const rows = await this.prisma.bodyMeasurement.findMany({
      where: {
        userId: this.userId,
        ...WEIGHT,
        date: {
          ...(range.from !== undefined && { gte: parseIsoDate(range.from) }),
          ...(range.to !== undefined && { lte: parseIsoDate(range.to) }),
        },
      },
      orderBy: { date: 'asc' },
    });
    return rows.map(toEntry);
  }

  async getLatestBodyWeight(onOrBefore?: string): Promise<BodyWeightEntry | null> {
    const row = await this.prisma.bodyMeasurement.findFirst({
      where: { userId: this.userId, ...WEIGHT, ...(onOrBefore !== undefined && { date: { lte: parseIsoDate(onOrBefore) } }) },
      orderBy: { date: 'desc' },
    });
    return row ? toEntry(row) : null;
  }

  async deleteBodyWeight(date: string): Promise<boolean> {
    const { count } = await this.prisma.bodyMeasurement.deleteMany({
      where: { userId: this.userId, ...WEIGHT, date: parseIsoDate(date) },
    });
    return count > 0;
  }
}
