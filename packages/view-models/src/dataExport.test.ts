// Only this test reads core's CSV entry: the module itself must not, since csv-parse needs a
// global Buffer that the phone doesn't have (#1618). noCsvEntry.test.ts guards that.
import { liftRecordExportFileName } from '@lifting-logbook/core/csv';
import type { DataSnapshotSummary, GoogleSheetLinkView, TrainingDataCounts } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
  GOOGLE_SHEET_TEXT,
  googleSheetErrorName,
  googleSheetFailure,
  googleSheetLinkIn,
  isGoogleSheetNotice,
  lastSyncedLine,
  backupDescription,
  backupHolds,
  backupMadeAt,
  clearedMessage,
  clearRowsLabel,
  countsChangedCounts,
  deleteBackupQuestion,
  restoredMessage,
  trainingDataCountLines,
  trainingDataTotal,
  trainingDataWriteFailure,
  DATA_EXPORT_MESSAGES,
  dataExportFailure,
  dataExportFileName,
  failureMessage,
  macrocycleLabel,
  setsExportQuery,
  setsListingSummary,
  setsPartButtonLabel,
  setsPartFileName,
  setsPartRange,
} from './dataExport';

const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

describe('dataExport (#3233)', () => {
  it('names the zip and each part by day', () => {
    expect(dataExportFileName('2026-12-29')).toBe('lifting-logbook-export-2026-12-29.zip');
    expect(setsPartFileName('2026-12-29', 1, 1)).toBe('lift-records-2026-12-29.csv');
    expect(setsPartFileName('2026-12-29', 2, 3, 'backup-')).toBe('backup-lift-records-2026-12-29-part-2-of-3.csv');
  });

  it('names a part as the API does', () => {
    for (const [part, parts] of [[1, 1], [1, 2], [2, 2], [3, 12]] as const) {
      expect(setsPartFileName('2026-12-29', part, parts)).toBe(liftRecordExportFileName('2026-12-29', part, parts));
    }
  });

  it('says a refused download was another one still being prepared', () => {
    expect(dataExportFailure({ status: 429, message: 'x' })).toBe(DATA_EXPORT_MESSAGES.busy);
    expect(dataExportFailure(timeout)).toBe(DATA_EXPORT_MESSAGES.timedOut);
    expect(dataExportFailure(new Error('Server error'))).toBe('Server error');
    expect(dataExportFailure('nope')).toBe(DATA_EXPORT_MESSAGES.failed);
  });

  it('prefers the timeout wording over a client’s own abort text', () => {
    expect(failureMessage(timeout, 'slow', 'fallback')).toBe('slow');
    expect(failureMessage(new Error(''), 'slow', 'fallback')).toBe('fallback');
  });

  it('sends only what is chosen, and a macrocycle only with a program that has them', () => {
    expect(setsExportQuery({ program: '', macrocycle: 'm1', from: '', to: '' })).toEqual({});
    expect(setsExportQuery({ program: 'p', macrocycle: 'm1', from: '2024-01-01', to: '' })).toEqual({
      program: 'p',
      macrocycle: 'm1',
      from: '2024-01-01',
    });
    expect(setsExportQuery({ program: NON_CYCLE_PROGRAM, macrocycle: 'm1', from: '', to: '2024-02-01' })).toEqual({
      program: NON_CYCLE_PROGRAM,
      to: '2024-02-01',
    });
  });

  it('labels macrocycles, listings and parts as the web shows them', () => {
    expect(macrocycleLabel({ macrocycleNum: 2, startDate: '2024-01-01', endDate: null } as never)).toBe(
      'Macrocycle 2, from 2024-01-01',
    );
    expect(macrocycleLabel({ macrocycleNum: 1, startDate: '2023-01-01', endDate: '2023-03-01' } as never)).toBe(
      'Macrocycle 1, from 2023-01-01 to 2023-03-01',
    );
    const part = { part: 1, from: '2024-01-01', to: '2024-03-31', rows: 1 };
    expect(setsListingSummary({ rows: 1, parts: [part], split: 's' })).toBe('1 set.');
    expect(setsListingSummary({ rows: 1204, parts: [part, { ...part, part: 2 }], split: 's' })).toBe('1,204 sets in 2 parts.');
    expect(setsPartButtonLabel(1, 1)).toBe('Download sets');
    expect(setsPartButtonLabel(2, 3)).toBe('Download part 2 of 3');
    expect(setsPartRange(part)).toBe('2024-01-01 to 2024-03-31, 1 set');
  });
});

describe('clear training data and backups (#3234)', () => {
  const NONE: TrainingDataCounts = {
    liftRecords: 0,
    macrocycles: 0,
    macrocycleDashboards: 0,
    macrocycleScheduledWorkouts: 0,
    trainingMaxes: 0,
    trainingMaxHistory: 0,
    liftModificationMaxes: 0,
    workoutDateOverrides: 0,
    workoutSkipOverrides: 0,
    workoutLiftOverrides: 0,
    workoutEndMarks: 0,
    focusDayStates: 0,
    importBatches: 0,
  };
  const counts = { ...NONE, liftRecords: 1_200, macrocycles: 1, trainingMaxHistory: 2, workoutSkipOverrides: 1 };
  const backup: DataSnapshotSummary = {
    id: 'a',
    kind: 'clear',
    createdAt: '2026-11-01T12:00:00.000Z',
    expiresAt: '2026-12-01T12:00:00.000Z',
    counts,
  };

  it('counts rows, and lists only the kinds that have some, one or many', () => {
    expect(trainingDataTotal(counts)).toBe(1_204);
    expect(clearRowsLabel(counts)).toBe('Clear 1,204 rows');
    expect(clearRowsLabel({ ...NONE, macrocycles: 1 })).toBe('Clear 1 row');
    expect(trainingDataCountLines(counts)).toEqual([
      '1,200 logged sets',
      '1 macrocycle',
      '2 training max changes',
      '1 skipped workout',
    ]);
  });

  it('says what a backup holds: the named kinds, then the rest together', () => {
    expect(backupHolds(counts)).toBe('1,200 logged sets, 1 macrocycle and 3 other rows');
    expect(backupHolds({ ...NONE, trainingMaxes: 1 })).toBe('1 training max');
    expect(backupHolds({ ...NONE, importBatches: 1 })).toBe('1 row');
    expect(backupHolds(NONE)).toBe('0 rows');
  });

  it('describes a clear backup and an import’s overwrite backup, with the time only when two share a day', () => {
    expect(backupDescription(backup, [backup])).toBe(
      'From clearing your data on November 1, 2026: 1,200 logged sets, 1 macrocycle and 3 other rows. Kept until December 1, 2026.',
    );
    const overwrite = { ...backup, id: 'b', kind: 'overwrite' as const, createdAt: '2026-11-01T15:30:00.000Z' };
    expect(backupDescription(overwrite, [backup, overwrite])).toMatch(
      /^From an import that replaced stored history on November 1, 2026 at \d{1,2}:30.*Undo that import from History’s Macrocycles tab to put it back\. Kept until December 1, 2026\.$/,
    );
    expect(backupMadeAt(backup, [backup, overwrite])).not.toBe(backupMadeAt(overwrite, [backup, overwrite]));
  });

  it('asks before deleting, warning that an overwrite backup’s import can’t be undone after', () => {
    expect(deleteBackupQuestion(backup)).toBe('Delete the backup from November 1, 2026? This can’t be undone.');
    expect(deleteBackupQuestion({ ...backup, kind: 'overwrite' })).toMatch(/import that replaced this history can’t be undone after that/);
  });

  it('says what was cleared and restored', () => {
    expect(clearedMessage(backup)).toBe('Cleared 1,204 rows. The backup is kept until December 1, 2026.');
    expect(restoredMessage(counts)).toEqual({
      before:
        'Restored 1,200 logged sets, 1 macrocycle and 3 other rows. A backup can be restored once, so it’s no longer listed below. Your training is back in ',
      place: 'History',
      after: '.',
    });
  });

  it('reads the current counts from a counts-changed refusal, and nothing from any other error', () => {
    expect(countsChangedCounts({ code: 'counts-changed', body: { counts } })).toBe(counts);
    expect(countsChangedCounts({ code: 'not-found', body: { counts } })).toBeUndefined();
    expect(countsChangedCounts(new Error('x'))).toBeUndefined();
    expect(countsChangedCounts(null)).toBeUndefined();
    // A body missing a count would total NaN, so it isn't taken.
    expect(countsChangedCounts({ code: 'counts-changed', body: { counts: { liftRecords: 3 } } })).toBeUndefined();
    expect(countsChangedCounts({ code: 'counts-changed', body: null })).toBeUndefined();
  });

  it('tells the lifter to check the backups when a write timed out', () => {
    expect(trainingDataWriteFailure(timeout, 'fallback')).toMatch(/may or may not have finished. Check your backups/);
    expect(trainingDataWriteFailure(new Error('Server says no.'), 'fallback')).toBe('Server says no.');
    expect(trainingDataWriteFailure('x', 'fallback')).toBe('fallback');
  });
});

// spec: requirement-303
describe('the Google Sheet link (#3235)', () => {
  const LINKED: GoogleSheetLinkView = {
    configured: true,
    status: 'linked',
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/x',
    lastMirroredAt: '2026-12-01T12:00:00.000Z',
    syncFailed: false,
  };
  const apiError = (error: unknown) => Object.assign(new Error('x'), { name: 'ApiClientError', body: { error } });

  it('knows its notice codes and nothing else', () => {
    expect(isGoogleSheetNotice('linked')).toBe(true);
    expect(isGoogleSheetNotice('unstarted')).toBe(true);
    expect(isGoogleSheetNotice('toString')).toBe(false);
    expect(isGoogleSheetNotice(['linked'])).toBe(false);
  });

  it('reads the API’s error name from the body’s error, not its code', () => {
    expect(googleSheetErrorName(apiError('google-sheet-missing'))).toBe('google-sheet-missing');
    expect(googleSheetErrorName(apiError(42))).toBeUndefined();
    expect(googleSheetErrorName(null)).toBeUndefined();
  });

  it('turns a 409 into the state it names, a timeout into its own words, and anything else into the fallback', () => {
    expect(googleSheetFailure(apiError('google-sheet-needs-relink'), 'fallback')).toEqual({
      message: GOOGLE_SHEET_TEXT.needsRelink,
      status: 'needs_relink',
    });
    expect(googleSheetFailure(apiError('google-sheet-not-linked'), 'fallback')).toEqual({ message: 'No sheet is linked.', status: 'unlinked' });
    expect(googleSheetFailure(apiError('constructor'), 'fallback')).toEqual({ message: 'fallback' });
    expect(googleSheetFailure(timeout, 'fallback')).toEqual({ message: GOOGLE_SHEET_TEXT.timedOut });
  });

  it('drops the sheet and sync time from a link that becomes unlinked, and keeps them otherwise', () => {
    expect(googleSheetLinkIn(LINKED, 'unlinked')).toEqual({ ...LINKED, status: 'unlinked', spreadsheetUrl: null, lastMirroredAt: null });
    expect(googleSheetLinkIn(LINKED, 'sheet_missing')).toEqual({ ...LINKED, status: 'sheet_missing' });
  });

  it('says when it last synced, or that it hasn’t yet', () => {
    expect(lastSyncedLine(LINKED)).toMatch(/^Last synced .*2026.*\.$/);
    expect(lastSyncedLine({ ...LINKED, lastMirroredAt: null })).toBe(GOOGLE_SHEET_TEXT.notSynced);
  });
});
