import type { ImportUndoResponse } from '@lifting-logbook/types';

/** An undo's outcome, worded as the import wizard words it: History and Settings show it (#1257, #1405). */
export function undoSummary(result: ImportUndoResponse): string {
  return (
    `Undo complete: ${result.restored} restored` +
    (result.skipped > 0 ? `, ${result.skipped} skipped` : '') +
    // Rows are flagged for several reasons, not only an edit since the import (#1795).
    (result.flagged.length > 0 ? `, ${result.flagged.length} flagged` : '') +
    '.'
  );
}

/** The reasons an undo flagged rows, in the order they first appear, each with its row count (#1795). */
export function flaggedReasons(result: ImportUndoResponse): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const { reason } of result.flagged) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].map(([reason, count]) => ({ reason, count }));
}
