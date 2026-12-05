import { PrismaClient } from '@prisma/client';
import { BodyWeightEntry, WeightUnit } from '@lifting-logbook/types';
import { IBodyWeightRepository } from '../../ports/IBodyWeightRepository';

type Row = { date: Date; weight: number; unit: string };

const toEntry = (row: Row): BodyWeightEntry => ({ date: row.date, weight: row.weight, unit: row.unit as WeightUnit });

/** A bare `YYYY-MM-DD` as the UTC midnight Prisma stores in a `@db.Date` column. */
const toDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);

export class PrismaBodyWeightRepository implements IBodyWeightRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async recordBodyWeight(entry: BodyWeightEntry): Promise<void> {
    const { date, weight, unit } = entry;
    await this.prisma.bodyWeight.upsert({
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
          ...(range.from !== undefined && { gte: toDate(range.from) }),
          ...(range.to !== undefined && { lte: toDate(range.to) }),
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
      where: { userId: this.userId, date: toDate(date) },
    });
    return count > 0;
  }
}
