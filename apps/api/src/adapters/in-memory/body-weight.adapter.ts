import { Injectable } from '@nestjs/common';
import { toIsoDate } from '@lifting-logbook/core';
import { BodyWeightEntry } from '@lifting-logbook/types';
import { IBodyWeightRepository } from '../../ports/IBodyWeightRepository';

@Injectable()
export class InMemoryBodyWeightRepository implements IBodyWeightRepository {
  /** Keyed by `YYYY-MM-DD`: one weigh-in per date. */
  private entries = new Map<string, BodyWeightEntry>();

  async recordBodyWeight(entry: BodyWeightEntry): Promise<void> {
    this.entries.set(toIsoDate(entry.date), entry);
  }

  async recordBodyWeights(entries: readonly BodyWeightEntry[]): Promise<void> {
    for (const entry of entries) this.entries.set(toIsoDate(entry.date), entry);
  }

  async listBodyWeights(range: { from?: string; to?: string } = {}): Promise<BodyWeightEntry[]> {
    return [...this.entries.entries()]
      .filter(([date]) => (range.from === undefined || date >= range.from) && (range.to === undefined || date <= range.to))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, entry]) => entry);
  }

  async getLatestBodyWeight(): Promise<BodyWeightEntry | null> {
    const entries = await this.listBodyWeights();
    return entries[entries.length - 1] ?? null;
  }

  async deleteBodyWeight(date: string): Promise<boolean> {
    return this.entries.delete(date);
  }
}
