import type { ImportCommitResponse, ImportUndoResponse } from '@lifting-logbook/types';
import { UNDO_ALREADY_GONE, completedTabSummary, undoSummary, undoneElsewhere } from './importUndo';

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
      removed: 0,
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
    expect(completedTabSummary({ name: 'Maxes 2026', result, undo: { batchId: 'b-1', restored: 2, removed: 0, skipped: 0, flagged: [] } }).undone).toBe(
      'Undone (2 restored).',
    );
  });

  it('names created rows as removed and changed rows as restored (#3460)', () => {
    expect(completedTabSummary({ name: 'Maxes 2026', result, undo: { batchId: 'b-1', restored: 3, removed: 2, skipped: 0, flagged: [] } }).undone).toBe(
      'Undone (2 removed, 1 restored).',
    );
  });
});

describe('undoSummary (#3460)', () => {
  const undo = (restored: number, removed: number): ImportUndoResponse => ({ batchId: 'b-1', restored, removed, skipped: 0, flagged: [] });

  it('says rows the import created were removed, and rows it changed were restored', () => {
    expect(undoSummary(undo(3, 2))).toBe('Undo complete: 2 removed, 1 restored.');
    expect(undoSummary(undo(2, 2))).toBe('Undo complete: 2 removed.');
    expect(undoSummary(undo(1, 0))).toBe('Undo complete: 1 restored.');
    expect(undoSummary(undo(0, 0))).toBe('Undo complete: 0 restored.');
  });

  it('says an import already gone had nothing left to undo, in plain words', () => {
    const gone = undoneElsewhere(Object.assign(new Error('gone'), { name: 'ApiClientError', status: 404, code: 'import-batch-not-found' }), 'b-1');
    expect(gone && undoSummary(gone)).toBe(UNDO_ALREADY_GONE);
    expect(UNDO_ALREADY_GONE).not.toMatch(/HTTP|404/);
  });

  it('takes only the API saying the import is gone for an import already gone', () => {
    const apiError = (status: number, code?: string) => Object.assign(new Error('x'), { name: 'ApiClientError', status, code });
    expect(undoneElsewhere(apiError(404, 'program-not-found'), 'b-1')).toBeNull();
    expect(undoneElsewhere(apiError(404), 'b-1')).toBeNull();
    expect(undoneElsewhere(Object.assign(new Error('x'), { status: 404, code: 'import-batch-not-found' }), 'b-1')).toBeNull();
  });

  it('reads every row as restored from an API that sends no removed count', () => {
    const old = { batchId: 'b-1', restored: 3, skipped: 0, flagged: [] } as unknown as ImportUndoResponse;
    expect(undoSummary(old)).toBe('Undo complete: 3 restored.');
  });
});
