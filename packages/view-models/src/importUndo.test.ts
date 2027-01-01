import type { ImportCommitResponse, ImportUndoResponse } from '@lifting-logbook/types';
import { completedTabSummary } from './importUndo';

// The "Tabs imported earlier" line, shared by the web and the phone (#3417).
describe('completedTabSummary', () => {
  const result: ImportCommitResponse = { destination: 'training-maxes', batchId: 'b-1', created: 2, updated: 1, skipped: 0 };

  it('says what a tab wrote, with no undo yet', () => {
    expect(completedTabSummary({ name: 'Maxes 2026', result, undo: null })).toEqual({
      written: 'Maxes 2026 — Training Maxes: 2 created, 1 updated, 0 skipped.',
      undone: null,
    });
  });

  it('adds what the undo did, with each flagged reason', () => {
    const undo: ImportUndoResponse = {
      batchId: 'b-1',
      restored: 3,
      skipped: 0,
      flagged: [
        { key: 'a', reason: 'edited since the import' },
        { key: 'b', reason: 'edited since the import' },
        { key: 'c', reason: 'not found' },
      ],
    };
    expect(completedTabSummary({ name: 'Maxes 2026', result, undo }).undone).toBe(
      'Undone (3 restored, 3 flagged: edited since the import; not found).',
    );
    expect(completedTabSummary({ name: 'Maxes 2026', result, undo: { batchId: 'b-1', restored: 2, skipped: 0, flagged: [] } }).undone).toBe(
      'Undone (2 restored).',
    );
  });
});
