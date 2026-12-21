import { TrainingMaxHistoryEntry } from '@lifting-logbook/core';

export interface TrainingMaxHistoryFilters {
  lift?: string;
  source?: 'test' | 'program';
  isPR?: boolean;
}

export interface ITrainingMaxHistoryRepository {
  /** Newest date first; on one date, the entry recorded last first (#908). */
  getHistory(program: string, filters?: TrainingMaxHistoryFilters): Promise<TrainingMaxHistoryEntry[]>;
  appendHistoryEntries(program: string, entries: Omit<TrainingMaxHistoryEntry, 'id'>[]): Promise<void>;
  updateHistoryEntry(
    program: string,
    id: string,
    update: { isPR?: boolean; goalMet?: boolean },
  ): Promise<TrainingMaxHistoryEntry>;

  /** Deletes every training-max-history entry for a program. No-op if none exist. */
  deleteAllHistory(program: string): Promise<void>;
}
