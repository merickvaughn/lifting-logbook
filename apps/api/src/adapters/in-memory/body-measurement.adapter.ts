import { Injectable } from '@nestjs/common';
import { getMeasurementKind, toIsoDate } from '@lifting-logbook/core';
import { BodyMeasurementSide } from '@lifting-logbook/types';
import {
  BodyMeasurementEntry,
  BodyMeasurementInput,
  IBodyMeasurementRepository,
} from '../../ports/IBodyMeasurementRepository';

const key = (date: string, kind: string, side: string) => `${date}|${kind}|${side}`;

@Injectable()
export class InMemoryBodyMeasurementRepository implements IBodyMeasurementRepository {
  /** Keyed by date, kind and side: one value each, as the table's unique key holds. */
  private entries = new Map<string, BodyMeasurementEntry>();

  async listMeasurements(filter: { from?: string; to?: string; kind?: string } = {}): Promise<BodyMeasurementEntry[]> {
    return [...this.entries.values()]
      .filter((e) => {
        const date = toIsoDate(e.date);
        return (
          (filter.from === undefined || date >= filter.from) &&
          (filter.to === undefined || date <= filter.to) &&
          (filter.kind === undefined || e.kind === filter.kind)
        );
      })
      .sort((a, b) => toIsoDate(a.date).localeCompare(toIsoDate(b.date)) || a.kind.localeCompare(b.kind) || a.side.localeCompare(b.side));
  }

  async recordMeasurements(date: Date, values: readonly BodyMeasurementInput[]): Promise<void> {
    const day = toIsoDate(date);
    for (const value of values) {
      if (getMeasurementKind(value.kind)?.limb) {
        const others: BodyMeasurementSide[] = value.side === 'none' ? ['left', 'right'] : ['none'];
        for (const side of others) this.entries.delete(key(day, value.kind, side));
      }
      this.entries.set(key(day, value.kind, value.side), { date, ...value });
    }
  }

  async deleteMeasurement(date: string, kind: string, side: BodyMeasurementSide): Promise<boolean> {
    return this.entries.delete(key(date, kind, side));
  }
}
