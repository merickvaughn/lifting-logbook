import type { ImportUndoResponse } from '@lifting-logbook/types';
import { IMPORT_KIND_LABEL } from './importSteps';
import type { CompletedTab } from './importWizardState';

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

/**
 * A Google Sheet tab imported earlier in this run, as Done's "Tabs imported earlier" list words it
 * (#3417): what it wrote, and once undone, what the undo did. Both apps render the two parts.
 */
export function completedTabSummary(tab: Pick<CompletedTab, 'name' | 'result' | 'undo'>): { written: string; undone: string | null } {
  const { name, result, undo } = tab;
  const written = `${name} — ${IMPORT_KIND_LABEL[result.destination]}: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped.`;
  if (!undo) return { written, undone: null };
  const flagged = undo.flagged.length > 0 ? `, ${undo.flagged.length} flagged: ${flaggedReasons(undo).map((f) => f.reason).join('; ')}` : '';
  return { written, undone: `Undone (${undo.restored} restored${flagged}).` };
}

/** The reasons an undo flagged rows, in the order they first appear, each with its row count (#1795). */
export function flaggedReasons(result: ImportUndoResponse): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const { reason } of result.flagged) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].map(([reason, count]) => ({ reason, count }));
}
