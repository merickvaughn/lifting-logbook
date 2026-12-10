import { useEffect, useRef } from 'react';
import type { ImportCommitResponse } from '@lifting-logbook/types';
import { IMPORT_KIND_LABEL } from '@lifting-logbook/view-models/import';
import { MAX_RENDERED_IMPORT_SKIPS } from '@/lib/import-constants';
import { flaggedReasons, undoSummary } from '@/lib/importUndo';
import ImportMissingMaxes from '../ImportMissingMaxes';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';

/**
 * The undo's outcome. It replaces the Undo button, which takes focus with it, so the outcome takes
 * focus and is announced (#1795), as History's undo result is.
 */
function UndoOutcome({ summary }: { summary: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p ref={ref} role="status" tabIndex={-1}>
      {summary}
    </p>
  );
}

/** The commit's result, its undo, and the Google Sheets tabs imported earlier in this run. */
export function DoneStep({ w, commitResult }: { w: ImportWizardController; commitResult: ImportCommitResponse }) {
  const { state, props, source, commit } = w;
  const { undoResult, busy } = state;
  // A program-spec import writes to one program, the one its flagged rows are in.
  const flaggedProgram =
    commitResult.destination === 'program-spec'
      ? props.programs.find((p) => p.id === state.programId)?.name
      : undefined;
  return (
    <div className={styles.successBanner}>
      <p className={styles.successTitle}>{undoResult === null ? 'Import complete' : 'Import undone'}</p>
      <p className={styles.successBody}>
        {IMPORT_KIND_LABEL[commitResult.destination]}: {commitResult.created} created,{' '}
        {commitResult.updated} updated, {commitResult.skipped} skipped.
      </p>

      {/* Per-row skip detail (lift-records only, see ImportCommitResponse.skippedDetail). Capped
          like the error lists: up to MAX_IMPORT_ROWS rows can be reported as skipped, and
          <details> only hides this via UA styling, not by deferring React from creating every
          <li> on render (#911 review, ninth pass). */}
      {commitResult.skippedDetail && commitResult.skippedDetail.length > 0 && (
        <details className={styles.skippedDetailBox}>
          <summary>Skipped rows</summary>
          <ul className={styles.skippedDetailList}>
            {commitResult.skippedDetail.slice(0, MAX_RENDERED_IMPORT_SKIPS).map((s) => (
              <li key={`${s.row}-${s.naturalKey}`}>
                Row {s.row}: {s.label}
              </li>
            ))}
          </ul>
          {commitResult.skippedDetail.length > MAX_RENDERED_IMPORT_SKIPS && (
            <p className={styles.skippedOverflowNote}>
              …and {commitResult.skippedDetail.length - MAX_RENDERED_IMPORT_SKIPS} more
              skipped row(s) not shown.
            </p>
          )}
        </details>
      )}

      {/* Imported lifts with no training max (#1273). Gone once undone: the sets are too. */}
      {commitResult.destination === 'lift-records' &&
        commitResult.lifts &&
        commitResult.lifts.length > 0 &&
        undoResult === null && (
          <ImportMissingMaxes
            key={commitResult.batchId}
            program={state.programId}
            lifts={commitResult.lifts}
            preferredUnit={props.unit}
          />
        )}

      {/* Undo section */}
      {state.batchId !== null && undoResult === null && (
        <div className={styles.undoBanner}>
          <button type="button" className={styles.undoBtn} onClick={commit.handleUndo} disabled={busy}>
            {busy ? 'Undoing…' : 'Undo this import'}
          </button>
        </div>
      )}

      {undoResult !== null && (
        <div className={styles.undoBanner}>
          <UndoOutcome summary={undoSummary(undoResult)} />
          {/* Why each flagged row wasn't undone (#1795). A program's rows are named by week and
              offset in the reason, so the heading names the program. */}
          {undoResult.flagged.length > 0 && (
            <>
              <p className={styles.stepHint}>
                {flaggedProgram ? `Left for you to check in ${flaggedProgram}:` : 'Left for you to check:'}
              </p>
              <ul className={styles.skippedDetailList}>
                {flaggedReasons(undoResult).map(({ reason, count }) => (
                  <li key={reason}>{count > 1 ? `${reason} (${count} rows)` : reason}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {state.sourceMode === 'sheet' && state.completedTabs.length > 0 && (
        <div>
          {/* Every tab imported this session, including from an earlier fetch, so each keeps its Undo. */}
          <p className={styles.stepHint}>Tabs imported earlier</p>
          <ul className={styles.skippedDetailList}>
            {state.completedTabs.map((t, i) => (
              // A tab can be committed again after an undo, so the name alone is not unique.
              <li key={`${t.name}:${t.kind}:${i}`}>
                {t.name} — {IMPORT_KIND_LABEL[t.result.destination]}: {t.result.created} created,{' '}
                {t.result.updated} updated, {t.result.skipped} skipped.{' '}
                {t.undo ? (
                  <span>
                    Undone ({t.undo.restored} restored
                    {t.undo.flagged.length > 0 && `, ${t.undo.flagged.length} flagged: ${flaggedReasons(t.undo).map((f) => f.reason).join('; ')}`}).
                  </span>
                ) : (
                  t.batchId && (
                    <button
                      type="button"
                      className={styles.undoBtn}
                      onClick={() => source.handleUndoCompletedTab(t)}
                      disabled={busy}
                    >
                      Undo {t.name}
                    </button>
                  )
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {state.error && <p className={styles.errorNote}>{state.error}</p>}
    </div>
  );
}
