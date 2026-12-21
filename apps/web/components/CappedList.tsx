import type { ReactNode } from 'react';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';

const NOUN = { error: 'error(s)', skip: 'skipped row(s)' } as const;

interface CappedListProps<T> {
  items: readonly T[];
  /** How many there are in all. The server sends at most `IMPORT_LIST_LIMIT` items with the total (#928). */
  total: number;
  /** Which noun the note uses for the rows left out. */
  kind: keyof typeof NOUN;
  /** One `<li>`, with its key. */
  renderItem: (item: T, index: number) => ReactNode;
  listClassName: string;
  noteClassName: string;
}

/**
 * An import's list of errors or skipped rows: at most `IMPORT_LIST_LIMIT` items, then a note for
 * the rest (#927). A file can have 5,000 of either, and the note is what tells a lifter who fixes
 * the rows shown that more remain.
 */
export function CappedList<T>({ items, total, kind, renderItem, listClassName, noteClassName }: CappedListProps<T>) {
  const shown = items.slice(0, IMPORT_LIST_LIMIT);
  const hidden = total - shown.length;
  return (
    <>
      <ul className={listClassName}>{shown.map(renderItem)}</ul>
      {hidden > 0 && (
        <p className={noteClassName}>
          …and {hidden} more {NOUN[kind]} not shown.
        </p>
      )}
    </>
  );
}
