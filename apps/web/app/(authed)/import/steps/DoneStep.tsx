import { useEffect, useRef } from 'react';
import Link from 'next/link';
import type { ImportCommitResponse, ImportKind } from '@lifting-logbook/types';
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

/**
 * Where each kind's records show once imported (#1964). History takes the program; the
 * Settings pages for maxes and goals show only the active program's, so they say so.
 */
function recordsAt(kind: ImportKind, programId: string): { href?: string; text: string; note?: string } {
  const activeOnly = 'That page shows your active program, so make this program active on Programs if it isn’t.';
  switch (kind) {
    case 'lift-records':
      return { href: `/history?program=${encodeURIComponent(programId)}`, text: 'See them in History' };
    case 'training-maxes':
      return { href: '/settings/training-maxes', text: 'See them in Settings → Training Maxes', note: activeOnly };
    case 'strength-goals':
      return { href: '/settings/strength-goals', text: 'See them in Settings → Strength Goals', note: activeOnly };
    case 'program-spec':
      return { href: '/programs', text: 'See the program in Programs → My Programs' };
    case 'complexes':
    case 'groups':
      return { href: '/settings/groups', text: 'See them in Settings → Complexes & Groups' };
    case 'custom-lifts':
      // No page lists custom lifts; Training Maxes shows one only once it has a max.
      return { text: 'Custom lifts have no page of their own: they appear in the lift choices when you add a lift to a workout or a group' };
    case 'equipment':
      return { href: '/settings/equipment', text: 'See it in Settings → Equipment' };
    case 'day-groups':
      return {
        href: '/macrocycle',
        text: 'See them in a workout on that day, from your current macrocycle',
        note: activeOnly,
      };
  }
}

/** The commit's result, its undo, and the Google Sheets tabs imported earlier in this run. */
export function DoneStep({ w, commitResult }: { w: ImportWizardController; commitResult: ImportCommitResponse }) {
  const { state, props, source, commit, model } = w;
  const { undoResult, busy } = state;
  const excludedCount = (model.previewBody?.deltas ?? []).filter((d) => state.excludedKeys.has(d.key)).length;
  const programName = props.programs.find((p) => p.id === state.programId)?.name;
  const where = recordsAt(commitResult.destination, state.programId);
  // A program-spec import writes to one program, the one its flagged rows are in.
  const flaggedProgram = commitResult.destination === 'program-spec' ? programName : undefined;
  return (
    <div className={styles.successBanner}>
      <p className={styles.successTitle}>{undoResult === null ? 'Import complete' : 'Import undone'}</p>
      <p className={styles.successBody}>
        {IMPORT_KIND_LABEL[commitResult.destination]}
        {programName && ` into ${programName}`}: {commitResult.created} created,{' '}
        {commitResult.updated} updated, {commitResult.skipped} skipped.
        {excludedCount > 0 &&
          ` ${excludedCount === 1 ? 'The row you excluded was' : `The ${excludedCount} rows you excluded were`} left out.`}
      </p>
      {/* Where the records now are, so the lifter can check them without re-importing (#1964). */}
      {undoResult === null && (
        <p className={styles.successBody}>
          {where.href ? <Link href={where.href}>{where.text}</Link> : where.text}.{where.note && ` ${where.note}`}
        </p>
      )}
      {/* Why rows were skipped, in view rather than inside the collapsed list (#1964). For every
          kind a skip is a row already stored (by key, or by name for the create-only kinds);
          lift-records also lists them below. */}
      {commitResult.skipped > 0 && (
        <p className={styles.successBody}>
          The skipped rows are already in your logbook, so they were left as they are.
        </p>
      )}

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
              <ul className={styles.flaggedList}>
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

      {state.error && <p role="alert" className={styles.errorNote}>{state.error}</p>}
    </div>
  );
}
