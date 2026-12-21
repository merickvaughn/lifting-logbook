import type { ImportCommitResponse, ImportError, ImportErrorList, SkippedRecord } from '@lifting-logbook/types';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';

/**
 * An import's row errors as a response sends them (#928): the first {@link IMPORT_LIST_LIMIT}, how
 * many there were, and each code among them once.
 */
export function importErrorList(errors: readonly ImportError[]): ImportErrorList {
  return {
    errors: errors.slice(0, IMPORT_LIST_LIMIT),
    errorTotal: errors.length,
    errorCodes: [...new Set(errors.map((e) => e.code))],
  };
}

/** The first {@link IMPORT_LIST_LIMIT} items of a list a response sends, and how many it had (#928). */
export function cappedImportList<T>(items: readonly T[]): { items: T[]; total: number } {
  return { items: items.slice(0, IMPORT_LIST_LIMIT), total: items.length };
}

/** A lift-records commit's skipped rows as its response sends them: cut, with their total (#928). */
export function skippedDetailOf(
  detail: readonly SkippedRecord[],
): Required<Pick<ImportCommitResponse, 'skippedDetail' | 'skippedDetailTotal'>> {
  const { items, total } = cappedImportList(detail);
  return { skippedDetail: items, skippedDetailTotal: total };
}
