import { PrismaClient } from '@prisma/client';
import { parseIsoDate } from '@lifting-logbook/core';
import { BodyWeightEntry, WeightUnit } from '@lifting-logbook/types';
import { IBodyWeightRepository } from '../../ports/IBodyWeightRepository';

type Row = { date: Date; weight: number; unit: string };

const toEntry = (row: Row): BodyWeightEntry => ({ date: row.date, weight: row.weight, unit: row.unit as WeightUnit });

export class PrismaBodyWeightRepository implements IBodyWeightRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async recordBodyWeight(entry: BodyWeightEntry): Promise<void> {
    await this.upsert(entry);
  }

  /**
   * One after another on the request's client: `RlsInterceptor` already runs each request in a
   * transaction, so they commit together, and its transaction client has no `$transaction`.
   */
  async recordBodyWeights(entries: readonly BodyWeightEntry[]): Promise<void> {
    for (const entry of entries) await this.upsert(entry);
  }

  private upsert({ date, weight, unit }: BodyWeightEntry) {
    return this.prisma.bodyWeight.upsert({
      where: { userId_date: { userId: this.userId, date } },
      create: { userId: this.userId, date, weight, unit },
      update: { weight, unit },
    });
  }

  async listBodyWeights(range: { from?: string; to?: string } = {}): Promise<BodyWeightEntry[]> {
    const rows = await this.prisma.bodyWeight.findMany({
      where: {
        userId: this.userId,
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
    const row = await this.prisma.bodyWeight.findFirst({
      where: { userId: this.userId },
      orderBy: { date: 'desc' },
    });
    return row ? toEntry(row) : null;
  }

  async deleteBodyWeight(date: string): Promise<boolean> {
    const { count } = await this.prisma.bodyWeight.deleteMany({
      where: { userId: this.userId, date: parseIsoDate(date) },
    });
    return count > 0;
  }
}
