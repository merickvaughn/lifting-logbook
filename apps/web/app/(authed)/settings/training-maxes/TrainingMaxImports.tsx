'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { undoImport } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import {
  trainingMaxImportLabel,
  trainingMaxImportsJumpLabel,
  undoSummary,
  type CustomLiftName,
} from '@lifting-logbook/view-models/trainingMaxes';
import { logClientError } from '@/lib/log-client-error';
import styles from './TrainingMaxImports.module.css';

const IMPORTS_HEADING_ID = 'training-max-imports-heading';

const noSubscription = () => () => {};

/**
 * Whether this render runs in the browser after hydration. An import's time is the lifter's local
 * time (#3302), which the server can't know, so the server renders none and the browser fills it in.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(noSubscription, () => true, () => false);
}

/**
 * A link near the top of Training Maxes to the imports, which sit below every max (#3302). Shown
 * only when there is an import to undo.
 */
export function TrainingMaxImportsLink({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className={styles.jump}>
      <a href={`#${IMPORTS_HEADING_ID}`}>{trainingMaxImportsJumpLabel(count)}</a>
    </p>
  );
}

/**
 * The program's training-maxes imports, newest first, each with an Undo (#1405), so an import can
 * be undone after the wizard's Done step is gone. Each names its program and lifts, with its time
 * in local time (#3302). An undo asks first, and one runs at a time. `failed` says the list
 * couldn't be read, so no Undo is offered.
 */
export default function TrainingMaxImports({
  imports,
  programName,
  customLifts,
  failed = false,
}: {
  imports: TrainingMaxImportBatchSummary[];
  /** The program's name, which labels each import (#3302). */
  programName: string;
  /** Names a custom lift an import changed, which it stores by id. */
  customLifts: readonly CustomLiftName[];
  failed?: boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ kind: 'confirm' | 'trigger'; id: string } | 'result' | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());

  // Focus follows the control that replaced the one focused: the confirm button when it opens, the
  // Undo button again on Cancel, and the outcome once the undo is done.
  useEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget === 'result') resultRef.current?.focus();
    else if (focusTarget.kind === 'confirm') confirmButton.current?.focus();
    else triggers.current.get(focusTarget.id)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  async function handleUndo(batch: TrainingMaxImportBatchSummary) {
    setBusy(true);
    setError(null);
    try {
      const undone = await undoImport(batch.program, batch.id, localToday());
      setConfirming(null);
      setResult(undoSummary(undone));
      setFocusTarget('result');
      router.refresh();
    } catch (e) {
      logClientError('undoImport', e, { programId: batch.program, batchId: batch.id });
      setError({ id: batch.id, message: e instanceof Error ? e.message : 'Undo failed' });
      // The confirm button was disabled while the undo ran, which drops its focus: hand it back.
      setFocusTarget({ kind: 'confirm', id: batch.id });
    } finally {
      setBusy(false);
    }
  }

  if (imports.length === 0 && result === null && !failed) return null;

  return (
    <section className={styles.section} aria-labelledby={IMPORTS_HEADING_ID}>
      <h2 id={IMPORTS_HEADING_ID} className={styles.heading}>
        Imported training maxes
      </h2>
      {failed ? (
        <p role="status" className={styles.failed}>
          Undoing a training-max import isn’t available right now. Refresh the page in a moment to try again.
        </p>
      ) : (
        <p className={styles.intro}>
          Newest first. Undo an import to put back the maxes it changed. A max edited since the import is left as it is.
        </p>
      )}
      {/* Always mounted, so the outcome is announced when it appears. */}
      <div role="status">
        {result !== null && (
          <p ref={resultRef} tabIndex={-1} className={styles.result}>
            {result}
          </p>
        )}
      </div>
      <ul className={styles.list}>
        {imports.map((batch) => {
          const label = trainingMaxImportLabel(batch, programName, customLifts);
          const question = `undo-question-${batch.id}`;
          return (
            <li key={batch.id} className={styles.item}>
              <span className={styles.label}>
                <span>{label.what}</span>
                <time dateTime={batch.createdAt} className={styles.when}>
                  {hydrated ? label.when : ''}
                </time>
              </span>
              {confirming === batch.id ? (
                <>
                  <span id={question} className={styles.question}>
                    Undo the import of {label.what}?
                  </span>
                  <button
                    ref={confirmButton}
                    type="button"
                    className={styles.button}
                    aria-describedby={question}
                    onClick={() => handleUndo(batch)}
                    disabled={busy}
                  >
                    {busy ? 'Undoing…' : 'Undo import'}
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => {
                      setConfirming(null);
                      setFocusTarget({ kind: 'trigger', id: batch.id });
                    }}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  ref={(el) => {
                    if (el) triggers.current.set(batch.id, el);
                    else triggers.current.delete(batch.id);
                  }}
                  type="button"
                  className={styles.button}
                  aria-label={hydrated ? label.undoLabel : label.undoLabelUntimed}
                  onClick={() => {
                    setConfirming(batch.id);
                    setError(null);
                    setResult(null);
                    setFocusTarget({ kind: 'confirm', id: batch.id });
                  }}
                  disabled={busy}
                >
                  Undo import
                </button>
              )}
              {error?.id === batch.id && (
                <p role="alert" className={styles.error}>
                  {error.message}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
