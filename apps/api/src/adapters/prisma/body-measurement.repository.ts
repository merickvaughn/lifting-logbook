import { PrismaClient } from '@prisma/client';
import { getMeasurementKind, parseIsoDate } from '@lifting-logbook/core';
import { BodyMeasurementSide, BodyMeasurementUnit } from '@lifting-logbook/types';
import {
  BodyMeasurementEntry,
  BodyMeasurementInput,
  IBodyMeasurementRepository,
} from '../../ports/IBodyMeasurementRepository';
import { runBatch } from './prisma-tx.util';

type Row = { date: Date; kind: string; side: string; value: number; unit: string };

const toEntry = (row: Row): BodyMeasurementEntry => ({
  date: row.date,
  kind: row.kind,
  side: row.side as BodyMeasurementSide,
  value: row.value,
  unit: row.unit as BodyMeasurementUnit,
});

/** The sides a value on `side` replaces besides its own: a limb holds one form per date. */
const otherForm = (kind: string, side: BodyMeasurementSide): BodyMeasurementSide[] =>
  !getMeasurementKind(kind)?.limb ? [] : side === 'none' ? ['left', 'right'] : ['none'];

export class PrismaBodyMeasurementRepository implements IBodyMeasurementRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async listMeasurements(filter: { from?: string; to?: string; kind?: string } = {}): Promise<BodyMeasurementEntry[]> {
    const rows = await this.prisma.bodyMeasurement.findMany({
      where: {
        userId: this.userId,
        ...(filter.kind !== undefined && { kind: filter.kind }),
        date: {
          ...(filter.from !== undefined && { gte: parseIsoDate(filter.from) }),
          ...(filter.to !== undefined && { lte: parseIsoDate(filter.to) }),
        },
      },
      orderBy: [{ date: 'asc' }, { kind: 'asc' }, { side: 'asc' }],
    });
    return rows.map(toEntry);
  }

  /** All or none, on the request's transaction client or in a transaction of their own. */
  async recordMeasurements(date: Date, values: readonly BodyMeasurementInput[]): Promise<void> {
    const { userId } = this;
    await runBatch(this.prisma, (db) =>
      values.flatMap(({ kind, side, value, unit }) => {
        const others = otherForm(kind, side);
        return [
          ...(others.length > 0 ? [db.bodyMeasurement.deleteMany({ where: { userId, date, kind, side: { in: others } } })] : []),
          db.bodyMeasurement.upsert({
            where: { userId_date_kind_side: { userId, date, kind, side } },
            create: { userId, date, kind, side, value, unit },
            update: { value, unit },
          }),
        ];
      }),
    );
  }

  async deleteMeasurement(date: string, kind: string, side: BodyMeasurementSide): Promise<boolean> {
    const { count } = await this.prisma.bodyMeasurement.deleteMany({
      where: { userId: this.userId, date: parseIsoDate(date), kind, side },
    });
    return count > 0;
  }
}
