'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { formatWeight, type MaxResetProposal } from '@lifting-logbook/core';
import { updateLiftRecord, updateTrainingMaxes } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { useFocusTrap } from '@/lib/useFocusTrap';
import styles from './MissingMaxDialog.module.css';
import rowStyles from './MaxResetDialog.module.css';

/** A proposal with the ids of the lift's logged sets in this workout that its answer holds. */
export type MaxResetRow = MaxResetProposal & { recordIds: readonly string[] };

/**
 * After **Finish workout** (#1580): each lift whose working sets changed today, with the training
 * max its heaviest weight proposes. Either answer holds the lift's sets (`holdsMax`), so the
 * end-of-macrocycle pass doesn't read them again: **Yes** also writes the proposed max, **No**
 * leaves the max as it is. **Not now** (or Esc) leaves the rest unanswered, and the end of the
 * macrocycle reads their sets as it always has. Every way out calls `onDone` once.
 */
export default function MaxResetDialog({
  program,
  macrocycleId,
  proposals,
  unit,
  onDone,
}: {
  program: string;
  macrocycleId?: string;
  proposals: readonly MaxResetRow[];
  unit: WeightUnit;
  onDone: () => void;
}) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(proposals);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const left = useRef(false);

  const leave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    onDone();
  }, [onDone]);

  useFocusTrap(dialogRef, { active: true, onEscape: leave, returnFocus: () => null });

  useEffect(() => {
    if (rows.length === 0) leave();
  }, [rows.length, leave]);

  // An answered row took focus with it: move it to the next row's first button.
  useEffect(() => {
    if (rows.length > 0 && rows.length < proposals.length) {
      dialogRef.current?.querySelector<HTMLButtonElement>('li button')?.focus();
    }
  }, [rows.length, proposals.length]);

  const weight = (lbs: number) => formatWeight(lbs, 'lbs', unit);

  async function answer(row: MaxResetRow, accept: boolean) {
    setBusy(row.lift);
    setError(null);
    let op = 'updateLiftRecord';
    try {
      // The sets are held before the max is written: a hold that fails leaves the max alone, and a
      // max written over sets still read at the macrocycle's end could move twice.
      for (const recordId of row.recordIds) {
        await updateLiftRecord(program, recordId, { holdsMax: true }, macrocycleId);
      }
      if (accept) {
        op = 'updateTrainingMaxes';
        await updateTrainingMaxes(program, { maxes: [{ lift: row.lift, weight: row.proposedMax, unit: 'lbs' }] });
      }
      setRows((prev) => prev.filter((r) => r.lift !== row.lift));
      setNotice(
        accept
          ? `${row.lift}'s training max is now ${weight(row.proposedMax)}.`
          : `${row.lift}'s training max stays ${weight(row.currentMax)}.`,
      );
    } catch (err) {
      logClientError(op, err, {
        program,
        source: 'finish-max-reset',
        lift: row.lift,
        accept,
      });
      setError(`Couldn't save your answer for ${row.lift}. Try again, or choose Not now.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-intro`}
      >
        <h2 id={`${id}-title`} className={styles.title}>
          Reset training maxes?
        </h2>
        <p id={`${id}-intro`} className={styles.intro}>
          You changed these lifts today. Choose whether each one&apos;s training max follows what you lifted. Either
          way, today&apos;s sets won&apos;t move the max again at the end of the macrocycle.
        </p>
        <p role="status" className={styles.notice}>
          {notice}
        </p>
        <ul className={rowStyles.list}>
          {rows.map((row) => (
            <li key={row.lift} className={rowStyles.row} aria-label={row.lift}>
              <p className={rowStyles.text}>
                <strong>{row.lift}</strong>: {weight(row.currentMax)} → {weight(row.proposedMax)}.{' '}
                <span className={rowStyles.reason}>
                  {row.targetHit
                    ? `You hit the target reps at ${weight(row.topWeight)}.`
                    : `You missed the target reps at ${weight(row.topWeight)}.`}
                </span>
              </p>
              <div className={rowStyles.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => answer(row, false)}
                  disabled={busy !== null}
                >
                  No, keep {weight(row.currentMax)}
                </button>
                <button
                  type="button"
                  className={styles.primary}
                  onClick={() => answer(row, true)}
                  disabled={busy !== null}
                >
                  {busy === row.lift ? 'Saving…' : `Yes, set ${weight(row.proposedMax)}`}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.footer}>
          <button type="button" className={styles.secondary} onClick={leave} disabled={busy !== null}>
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
