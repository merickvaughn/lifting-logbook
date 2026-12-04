'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { currentMaxLookup, formatWeight, type MaxResetProposal } from '@lifting-logbook/core';
import { fetchTrainingMaxes, updateLiftRecord, updateTrainingMaxes } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { useFocusTrap } from '@/lib/useFocusTrap';
import styles from './FinishDialog.module.css';
import rowStyles from './MaxResetDialog.module.css';

/**
 * A proposal with the ids of the lift's logged sets in this workout that its answer holds, and,
 * when it holds none, the sets it read as the logger saves them once answered (#1608).
 */
export type MaxResetRow = MaxResetProposal & { recordIds: readonly string[]; readSets: readonly string[] };

/**
 * After **Finish workout** (#1580): each lift whose working sets changed today, with the training
 * max its heaviest weight proposes. Either answer holds the lift's sets (`holdsMax`), so the
 * end-of-macrocycle pass doesn't read them again: **Yes** also writes the proposed max, **No**
 * leaves the max as it is. **Not now** (or Esc) leaves the rest unanswered, and the end of the
 * macrocycle reads their sets as it always has. Every way out calls `onDone` once. A saved answer
 * calls `onAnswered` with its row.
 *
 * An answer saves all or nothing: if a hold or the max write fails, the holds it made are undone,
 * so an unanswered lift's sets still move its max at the macrocycle's end.
 */
export default function MaxResetDialog({
  program,
  macrocycleId,
  proposals,
  unit,
  onAnswered,
  onDone,
}: {
  program: string;
  macrocycleId?: string;
  proposals: readonly MaxResetRow[];
  unit: WeightUnit;
  onAnswered?: (row: MaxResetRow) => void;
  onDone: () => void;
}) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [rows, setRows] = useState(proposals);
  const [busy, setBusy] = useState<string | null>(null);
  // Read by `leave`, which Esc calls: kept stable, it can't see `busy` state of a later render.
  const busyRef = useRef(false);
  const [error, setError] = useState<{ lift: string; accept: boolean; message: string } | null>(null);
  const [notice, setNotice] = useState('');
  const left = useRef(false);

  const leave = useCallback(() => {
    if (left.current || busyRef.current) return;
    left.current = true;
    onDone();
  }, [onDone]);

  // Focus starts on the title, not on a row's answer, so Enter can't answer a row unread.
  useFocusTrap(dialogRef, { active: true, onEscape: leave, initialFocusRef: titleRef, returnFocus: () => null });

  useEffect(() => {
    if (rows.length === 0) leave();
  }, [rows.length, leave]);

  // An answered row took focus with it: put it back on the title, above the rows left.
  useEffect(() => {
    if (rows.length > 0 && rows.length < proposals.length) titleRef.current?.focus();
  }, [rows.length, proposals.length]);

  // A failed answer re-enables its buttons, which lost focus while disabled: focus the one pressed,
  // so Enter tries the same answer again and never the other one.
  useEffect(() => {
    if (!error) return;
    const row = [...(dialogRef.current?.querySelectorAll<HTMLLIElement>('li') ?? [])].find(
      (li) => li.getAttribute('aria-label') === error.lift,
    );
    row?.querySelector<HTMLButtonElement>(`button[data-answer="${error.accept ? 'yes' : 'no'}"]`)?.focus();
  }, [error]);

  /** Whether the lift's max reads `proposedMax`: a write that reported failure may still have landed. */
  async function maxWasWritten(row: MaxResetRow): Promise<boolean> {
    try {
      const current = currentMaxLookup(await fetchTrainingMaxes(program))(row.lift);
      return current?.weight === row.proposedMax;
    } catch (err) {
      logClientError('fetchTrainingMaxes', err, { program, source: 'finish-max-reset', lift: row.lift });
      return false;
    }
  }

  const weight = (lbs: number) => formatWeight(lbs, 'lbs', unit);

  /** Undoes holds this answer made, best effort: a failure here is logged, and the row stays to retry. */
  async function release(recordIds: readonly string[], lift: string) {
    const undone = await Promise.allSettled(
      recordIds.map((recordId) => updateLiftRecord(program, recordId, { holdsMax: false }, macrocycleId)),
    );
    for (const result of undone) {
      if (result.status === 'rejected') {
        logClientError('updateLiftRecord', result.reason, { program, source: 'finish-max-reset-undo', lift });
      }
    }
  }

  async function answer(row: MaxResetRow, accept: boolean) {
    busyRef.current = true;
    setBusy(row.lift);
    setError(null);
    const fail = (op: string, err: unknown) => {
      logClientError(op, err, { program, source: 'finish-max-reset', lift: row.lift, accept });
      setError({
        lift: row.lift,
        accept,
        message: `Couldn't save your answer for ${row.lift}. Try again, or choose Not now.`,
      });
    };
    try {
      // The sets are held before the max is written: a max written over sets still read at the
      // macrocycle's end could move twice.
      const held = await Promise.allSettled(
        row.recordIds.map((recordId) => updateLiftRecord(program, recordId, { holdsMax: true }, macrocycleId)),
      );
      const holds = row.recordIds.filter((_, i) => held[i].status === 'fulfilled');
      const failed = held.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) {
        await release(holds, row.lift);
        fail('updateLiftRecord', failed.reason);
        return;
      }
      if (accept) {
        try {
          await updateTrainingMaxes(program, { maxes: [{ lift: row.lift, weight: row.proposedMax, unit: 'lbs' }] });
        } catch (err) {
          // Undoing the holds under a max that did move would let the sets move it again at the
          // macrocycle's end, so read it back first. A write that landed is a saved answer.
          if (!(await maxWasWritten(row))) {
            await release(holds, row.lift);
            fail('updateTrainingMaxes', err);
            return;
          }
          logClientError('updateTrainingMaxes', err, { program, source: 'finish-max-reset', lift: row.lift, accept });
        }
      }
      setRows((prev) => prev.filter((r) => r.lift !== row.lift));
      onAnswered?.(row);
      setNotice(
        accept
          ? `${row.lift}'s training max is now ${weight(row.proposedMax)}.`
          : `${row.lift}'s training max stays ${weight(row.currentMax)}.`,
      );
    } finally {
      busyRef.current = false;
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
        <h2 id={`${id}-title`} ref={titleRef} tabIndex={-1} className={styles.title}>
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
                    ? `You hit the target reps at ${weight(row.topWeight)}`
                    : `You missed the target reps at ${weight(row.topWeight)}`}
                  {row.bodyweight === undefined
                    ? '.'
                    : ` total, with ${weight(row.bodyweight.bodyWeight)} body weight and ${weight(
                        row.bodyweight.addedWeight,
                      )} added.`}
                </span>
              </p>
              <div className={rowStyles.actions}>
                <button
                  type="button"
                  data-answer="no"
                  className={styles.secondary}
                  onClick={() => answer(row, false)}
                  disabled={busy !== null}
                >
                  No, keep {weight(row.currentMax)}
                </button>
                <button
                  type="button"
                  data-answer="yes"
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
            {error.message}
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
