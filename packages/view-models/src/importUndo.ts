import type { ImportUndoResponse } from '@lifting-logbook/types';
import { apiErrorOf } from './apiError';
import { IMPORT_KIND_LABEL } from './importSteps';
import type { CompletedTab } from './importWizardState';

/**
 * An undo's outcome as the import wizard keeps it: the server's answer, or, when the server no
 * longer has the import (it was undone elsewhere, or the data was reset), a stand-in saying so
 * (#3460). Either way the wizard stops offering Undo for it.
 */
export type WizardUndoResult = ImportUndoResponse & { alreadyGone?: true };

/**
 * What an undo that failed leaves the wizard holding (#3460): when the server says the import
 * itself is gone (code `import-batch-not-found`: undone elsewhere, or the data was reset), a
 * stand-in saying nothing was left to undo, so Undo stops being offered. Any other failure,
 * another 404 included, is `null`: a real failure the caller logs and shows.
 */
export function undoneElsewhere(err: unknown, batchId: string): WizardUndoResult | null {
  if (apiErrorOf(err)?.code !== 'import-batch-not-found') return null;
  return { batchId, restored: 0, removed: 0, skipped: 0, flagged: [], alreadyGone: true };
}

/**
 * What the undo did to rows, in the lifter's words (#3460): rows the import created are removed,
 * rows it changed are restored.
 */
function undoneCounts(result: ImportUndoResponse): string[] {
  // An API from before #3460 sends no `removed`: every row then reads as restored, as it did.
  const removed = (result.removed as number | undefined) ?? 0;
  const putBack = result.restored - removed;
  return [
    ...(removed > 0 ? [`${removed} removed`] : []),
    // "0 restored" only when nothing was removed either, as an undo that changed nothing said.
    ...(putBack > 0 || removed === 0 ? [`${putBack} restored`] : []),
  ];
}

/** What Done says once an import turned out to be gone already (#3460). */
export const UNDO_ALREADY_GONE =
  'This import was already undone, or no longer exists, so there was nothing left to undo.';

/** What an undo's confirmation says it does, on the phone and the web (#3505). */
export const UNDO_CONFIRM_BODY = 'Everything it added goes, and what it changed goes back as it was.';

/** An undo's outcome, worded as the import wizard words it: History and Settings show it (#1257, #1405). */
export function undoSummary(result: WizardUndoResult): string {
  if (result.alreadyGone) return UNDO_ALREADY_GONE;
  return (
    `Undo complete: ${undoneCounts(result).join(', ')}` +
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
  if (undo.alreadyGone) return { written, undone: 'Already undone: nothing was left to undo.' };
  const flagged = undo.flagged.length > 0 ? `, ${undo.flagged.length} flagged: ${flaggedReasons(undo).map((f) => f.reason).join('; ')}` : '';
  return { written, undone: `Undone (${undoneCounts(undo).join(', ')}${flagged}).` };
}

/** The reasons an undo flagged rows, in the order they first appear, each with its row count (#1795). */
export function flaggedReasons(result: ImportUndoResponse): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const { reason } of result.flagged) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].map(([reason, count]) => ({ reason, count }));
}
