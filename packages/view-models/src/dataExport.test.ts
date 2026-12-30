// Only this test reads core's CSV entry: the module itself must not, since csv-parse needs a
// global Buffer that the phone doesn't have (#1618). noCsvEntry.test.ts guards that.
import { liftRecordExportFileName } from '@lifting-logbook/core/csv';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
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
