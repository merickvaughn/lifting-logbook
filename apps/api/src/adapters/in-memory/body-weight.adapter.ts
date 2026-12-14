import { Injectable } from '@nestjs/common';
import { BodyWeightEntry, WeightUnit } from '@lifting-logbook/types';
import { BodyMeasurementEntry, WEIGHT } from '../../ports/IBodyMeasurementRepository';
import { IBodyWeightRepository } from '../../ports/IBodyWeightRepository';
import { InMemoryBodyMeasurementRepository } from './body-measurement.adapter';

const toEntry = ({ date, value, unit }: BodyMeasurementEntry): BodyWeightEntry => ({ date, weight: value, unit: unit as WeightUnit });

/** Weigh-ins are the measurement store's kind `weight` values, as in the Prisma adapter (#1864, #1865). */
@Injectable()
export class InMemoryBodyWeightRepository implements IBodyWeightRepository {
  constructor(private readonly measurements: InMemoryBodyMeasurementRepository) {}

  async recordBodyWeight(entry: BodyWeightEntry): Promise<void> {
    await this.recordBodyWeights([entry]);
  }

  async recordBodyWeights(entries: readonly BodyWeightEntry[]): Promise<void> {
    for (const { date, weight, unit } of entries) {
      await this.measurements.recordMeasurements(date, [{ ...WEIGHT, value: weight, unit }]);
    }
  }

  async listBodyWeights(range: { from?: string; to?: string } = {}): Promise<BodyWeightEntry[]> {
    return (await this.measurements.listMeasurements({ ...range, kind: WEIGHT.kind })).map(toEntry);
  }

  async getLatestBodyWeight(onOrBefore?: string): Promise<BodyWeightEntry | null> {
    const entries = await this.listBodyWeights(onOrBefore === undefined ? {} : { to: onOrBefore });
    return entries[entries.length - 1] ?? null;
  }

  async deleteBodyWeight(date: string): Promise<boolean> {
    return this.measurements.deleteMeasurement(date, WEIGHT.kind, WEIGHT.side);
  }
}
