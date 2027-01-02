import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { localDateTime, trainingMaxImportLabel } from './trainingMaxes';

const batch = (lifts: string[] | undefined): TrainingMaxImportBatchSummary => ({
  id: 'b1',
  program: '531-bbb',
  createdAt: '2026-12-30T01:27:00.000Z',
  ...(lifts ? { lifts } : {}),
});

describe('trainingMaxImportLabel (#3302, #3461)', () => {
  it('names the program and the lifts, sorted by name', () => {
    expect(trainingMaxImportLabel(batch(['Squat', 'Bench Press']), '5/3/1 BBB', []).what).toBe(
      'Bench Press and Squat into 5/3/1 BBB',
    );
    expect(trainingMaxImportLabel(batch(['Squat']), '5/3/1 BBB', []).what).toBe('Squat into 5/3/1 BBB');
  });

  it('names three lifts and counts the rest', () => {
    expect(trainingMaxImportLabel(batch(['Squat', 'Deadlift', 'Bench Press']), 'P', []).what).toBe(
      'Bench Press, Deadlift and Squat into P',
    );
    expect(trainingMaxImportLabel(batch(['Squat', 'Deadlift', 'Bench Press', 'Overhead Press', 'Row']), 'P', []).what).toBe(
      'Bench Press, Deadlift, Overhead Press and 2 more into P',
    );
  });

  it('names a custom lift, stored by id, by its name', () => {
    const custom = [{ id: 'custom-abc', name: 'Zercher Squat' }];
    expect(trainingMaxImportLabel(batch(['custom-abc', 'Squat']), 'P', custom).what).toBe('Squat and Zercher Squat into P');
  });

  it('names the program alone when an older API sends no lifts', () => {
    expect(trainingMaxImportLabel(batch(undefined), 'P', []).what).toBe('Training maxes into P');
    expect(trainingMaxImportLabel(batch([]), 'P', []).what).toBe('Training maxes into P');
  });

  it('gives the time in local time, with no UTC, and names both in the Undo label', () => {
    const label = trainingMaxImportLabel(batch(['Squat']), 'P', []);
    expect(label.when).toBe(localDateTime('2026-12-30T01:27:00.000Z'));
    expect(label.when).not.toContain('UTC');
    expect(label.undoLabel).toBe(`Undo the import of Squat into P, ${label.when}`);
    expect(label.undoLabelUntimed).toBe('Undo the import of Squat into P');
  });
});
