import type { ImportError, SkippedRecord } from '@lifting-logbook/types';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';
import { cappedImportList, importErrorList, skippedDetailOf } from './importLists';

const error = (row: number, code: ImportError['code']): ImportError => ({ row, code, message: code });

describe('import lists (#928)', () => {
  it('cuts errors to the limit and keeps the total and every code, once each', () => {
    const errors = [
      ...Array.from({ length: IMPORT_LIST_LIMIT + 4 }, (_, i) => error(i + 1, 'weight-invalid')),
      error(IMPORT_LIST_LIMIT + 5, 'unrecognized-lift'),
    ];
    const list = importErrorList(errors);
    expect(list.errors).toEqual(errors.slice(0, IMPORT_LIST_LIMIT));
    expect(list.errorTotal).toBe(IMPORT_LIST_LIMIT + 5);
    expect(list.errorCodes).toEqual(['weight-invalid', 'unrecognized-lift']);
  });

  it('leaves a short list whole', () => {
    expect(importErrorList([error(1, 'lift-empty')])).toEqual({
      errors: [error(1, 'lift-empty')],
      errorTotal: 1,
      errorCodes: ['lift-empty'],
    });
    expect(cappedImportList([1, 2])).toEqual({ items: [1, 2], total: 2 });
  });

  it('cuts a commit’s skipped rows and counts them', () => {
    const detail: SkippedRecord[] = Array.from({ length: IMPORT_LIST_LIMIT + 1 }, (_, i) => ({
      row: i + 1,
      naturalKey: `k${i}`,
      label: `row ${i + 1}`,
    }));
    const { skippedDetail, skippedDetailTotal } = skippedDetailOf(detail);
    expect(skippedDetail).toHaveLength(IMPORT_LIST_LIMIT);
    expect(skippedDetailTotal).toBe(IMPORT_LIST_LIMIT + 1);
  });
});
