import { PrismaClient } from '@prisma/client';
import { parseIsoDate } from '@lifting-logbook/core';
import { BodyWeightEntry, WeightUnit } from '@lifting-logbook/types';
import { IBodyWeightRepository } from '../../ports/IBodyWeightRepository';
import { PrismaExecutor, runBatch } from './prisma-tx.util';

type Row = { date: Date; value: number; unit: string };

/** A weigh-in is the body_measurement row of kind `weight` with no side (#1864). The export uses it too. */
export const WEIGHT = { kind: 'weight', side: 'none' } as const;

const toEntry = (row: Row): BodyWeightEntry => ({ date: row.date, weight: row.value, unit: row.unit as WeightUnit });

export class PrismaBodyWeightRepository implements IBodyWeightRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async recordBodyWeight(entry: BodyWeightEntry): Promise<void> {
    await this.upsert(entry);
  }

  /** All or none, on the request's transaction client or in a transaction of their own. */
  async recordBodyWeights(entries: readonly BodyWeightEntry[]): Promise<void> {
    await runBatch(this.prisma, (db) => entries.map((entry) => this.upsert(entry, db)));
  }

  private upsert({ date, weight, unit }: BodyWeightEntry, db: PrismaExecutor = this.prisma) {
    return db.bodyMeasurement.upsert({
      where: { userId_date_kind_side: { userId: this.userId, date, ...WEIGHT } },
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

  async getLatestBodyWeight(): Promise<BodyWeightEntry | null> {
    const row = await this.prisma.bodyMeasurement.findFirst({
      where: { userId: this.userId, ...WEIGHT },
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
