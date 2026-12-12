import { Injectable } from '@nestjs/common';
import { replacedSides, toIsoDate } from '@lifting-logbook/core';
import { BodyFatMethod, BodyMeasurementSide } from '@lifting-logbook/types';
import {
  BodyMeasurementEntry,
  BodyMeasurementInput,
  IBodyMeasurementRepository,
  methodColumn,
} from '../../ports/IBodyMeasurementRepository';

const key = (date: string, kind: string, side: string, method?: BodyFatMethod) => `${date}|${kind}|${side}|${methodColumn(method)}`;

@Injectable()
export class InMemoryBodyMeasurementRepository implements IBodyMeasurementRepository {
  /** Keyed by date, kind, side and method: one value each, as the table's unique key holds. */
  private entries = new Map<string, BodyMeasurementEntry>();

  async listMeasurements(
    filter: { from?: string; to?: string; kind?: string; kinds?: readonly string[]; excludeKind?: string } = {},
  ): Promise<BodyMeasurementEntry[]> {
    return [...this.entries.values()]
      .filter((e) => {
        const date = toIsoDate(e.date);
        return (
          (filter.from === undefined || date >= filter.from) &&
          (filter.to === undefined || date <= filter.to) &&
          (filter.kind === undefined || e.kind === filter.kind) &&
          (filter.kinds === undefined || filter.kinds.includes(e.kind)) &&
          (filter.excludeKind === undefined || e.kind !== filter.excludeKind)
        );
      })
      .sort(
        (a, b) =>
          toIsoDate(a.date).localeCompare(toIsoDate(b.date)) ||
          a.kind.localeCompare(b.kind) ||
          a.side.localeCompare(b.side) ||
          methodColumn(a.method).localeCompare(methodColumn(b.method)),
      );
  }

  async recordMeasurements(date: Date, values: readonly BodyMeasurementInput[]): Promise<void> {
    const day = toIsoDate(date);
    for (const value of values) {
      for (const side of replacedSides(value.kind, value.side)) this.entries.delete(key(day, value.kind, side));
      this.entries.set(key(day, value.kind, value.side, value.method), { date, ...value });
    }
  }

  async deleteMeasurement(date: string, kind: string, side: BodyMeasurementSide, method?: BodyFatMethod): Promise<boolean> {
    return this.entries.delete(key(date, kind, side, method));
  }
}
