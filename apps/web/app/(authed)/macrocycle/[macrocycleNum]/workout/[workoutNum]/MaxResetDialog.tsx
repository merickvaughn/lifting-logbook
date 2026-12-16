'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { currentMaxLookup, formatWeight } from '@lifting-logbook/core';
import type { MaxResetRow } from '@lifting-logbook/view-models';
import {
  fetchBarbellComplexes,
  fetchTrainingMaxes,
  updateBarbellComplex,
  updateLiftRecord,
  updateTrainingMaxes,
} from '@/lib/client-api';
import { liftListing, type CustomLiftName } from '@/lib/liftNames';
import { logClientError } from '@/lib/log-client-error';
import { useFocusTrap } from '@/lib/useFocusTrap';
import styles from './FinishDialog.module.css';
import rowStyles from './MaxResetDialog.module.css';

// A row is a proposal with the logged sets its answer holds, defined with the logger's data (#1666).
// Re-exported so the tests written before the split import it unchanged.
export type { MaxResetRow };

const NO_CUSTOM_LIFTS: readonly CustomLiftName[] = [];

/** A row's key: a complex may share a lift's name. */
const keyOf = (row: MaxResetRow) => (row.complexId === undefined ? `lift:${row.lift}` : `complex:${row.complexId}`);

/** A write the API refused outright, so the max is known not to have moved. */
class WriteRefused extends Error {}

/**
 * What a row's answer writes and reads, by kind: a lift's training max (#1580), or a complex's own
 * max (#1594), whose log context also names the complex's id.
 */
function maxOpsOf(row: MaxResetRow, program: string) {
  const { complexId, proposedMax } = row;
  if (complexId === undefined) {
    return {
      writeOp: 'updateTrainingMaxes',
      readOp: 'fetchTrainingMaxes',
      context: { lift: row.lift },
      write: async () => {
        await updateTrainingMaxes(program, { maxes: [{ lift: row.lift, weight: proposedMax, unit: 'lbs' }] });
      },
      read: async () => currentMaxLookup(await fetchTrainingMaxes(program))(row.lift)?.weight,
    };
  }
  return {
    writeOp: 'updateBarbellComplex',
    readOp: 'fetchBarbellComplexes',
    context: { lift: row.lift, complexId },
    write: async () => {
      const result = await updateBarbellComplex(complexId, { trainingMax: proposedMax });
      // A 409 is a name conflict, which a write of the max alone can't meet; were one to come back,
      // the API refused the whole write.
      if (!result.ok) throw new WriteRefused(result.conflictMessage);
    },
    read: async () => (await fetchBarbellComplexes()).find((c) => c.id === complexId)?.trainingMax,
  };
}

/**
 * After **Finish workout** (#1580): each lift whose working sets changed today, with the training
 * max its heaviest weight proposes, then each complex whose rounds today differ from its own max
 * (#1594). Either answer holds the row's sets (`holdsMax`), so the end-of-macrocycle pass doesn't
 * read them again and a complex isn't asked about twice: **Yes** also writes the proposed max (a
 * complex's through `PATCH /lifts/complexes/:id`), **No** leaves the max as it is. **Not now** (or
 * Esc) leaves the rest unanswered, and the end of the macrocycle reads their sets as it always has.
 * Every way out calls `onDone` once. A saved answer calls `onAnswered` with its row. Once every row
 * is answered, the dialog asks nothing and offers no button while the next page loads (#2400).
 *
 * An answer saves all or nothing: if a hold or the max write fails, the holds it made are undone,
 * so an unanswered lift's sets still move its max at the macrocycle's end.
 *
 * A non-cycle workout (#1719) holds its sets under `setsProgram`, writes the max in `program`, the
 * active one, and says why it asks in its own `intro`.
 *
 * A lift is shown by name, as the set list shows it (#1503), and its max is written under the
 * `lift` the row stores, which may be a catalog or custom lift id (#1750).
 */
export default function MaxResetDialog({
  program,
  setsProgram = program,
  macrocycleId,
  proposals,
  customLifts = NO_CUSTOM_LIFTS,
  unit,
  intro,
  onAnswered,
  onDone,
}: {
  program: string;
  /** The program the sets are stored under, when it isn't `program`. */
  setsProgram?: string;
  macrocycleId?: string;
  proposals: readonly MaxResetRow[];
  /** Names for the rows stored under a custom lift's id. */
  customLifts?: readonly CustomLiftName[];
  unit: WeightUnit;
  /** Replaces the intro, which speaks of a program workout's changes and its macrocycle. */
  intro?: string;
  onAnswered?: (row: MaxResetRow) => void;
  onDone: () => void;
}) {
  const id = useId();
  const listing = useMemo(() => liftListing(proposals.map((p) => p.lift), customLifts), [proposals, customLifts]);
  // A complex's row carries the complex's own name.
  const shownName = (row: MaxResetRow) => (row.complexId === undefined ? listing(row.lift) : row.lift);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [rows, setRows] = useState(proposals);
  const [busy, setBusy] = useState<string | null>(null);
  // Read by `leave`, which Esc calls: kept stable, it can't see `busy` state of a later render.
  const busyRef = useRef(false);
  const [error, setError] = useState<{ key: string; accept: boolean; message: string } | null>(null);
  const [notice, setNotice] = useState('');
  const left = useRef(false);
  const allAnswered = rows.length === 0;

  const leave = useCallback(() => {
    if (left.current || busyRef.current) return;
    left.current = true;
    onDone();
  }, [onDone]);

  // Focus starts on the title, not on a row's answer, so Enter can't answer a row unread.
  useFocusTrap(dialogRef, { active: true, onEscape: leave, initialFocusRef: titleRef, returnFocus: () => null });

  useEffect(() => {
    if (allAnswered) leave();
  }, [allAnswered, leave]);

  // An answered row took focus with it: put it back on the title, above any rows left.
  useEffect(() => {
    if (rows.length < proposals.length) titleRef.current?.focus();
  }, [rows.length, proposals.length]);

  // A failed answer re-enables its buttons, which lost focus while disabled: focus the one pressed,
  // so Enter tries the same answer again and never the other one.
  useEffect(() => {
    if (!error) return;
    const row = [...(dialogRef.current?.querySelectorAll<HTMLLIElement>('li') ?? [])].find(
      (li) => li.dataset.row === error.key,
    );
    row?.querySelector<HTMLButtonElement>(`button[data-answer="${error.accept ? 'yes' : 'no'}"]`)?.focus();
  }, [error]);

  /**
   * Whether the row's max reads `proposedMax` after a write that failed: one that reported failure
   * may still have landed, unless the API refused it.
   */
  async function maxWasWritten(ops: ReturnType<typeof maxOpsOf>, row: MaxResetRow, err: unknown): Promise<boolean> {
    if (err instanceof WriteRefused) return false;
    try {
      return (await ops.read()) === row.proposedMax;
    } catch (readErr) {
      logClientError(ops.readOp, readErr, { program, source: 'finish-max-reset', ...ops.context });
      return false;
    }
  }

  const weight = (lbs: number) => formatWeight(lbs, 'lbs', unit);

  /** Undoes holds this answer made, best effort: a failure here is logged, and the row stays to retry. */
  async function release(recordIds: readonly string[], context: ReturnType<typeof maxOpsOf>['context']) {
    const undone = await Promise.allSettled(
      recordIds.map((recordId) => updateLiftRecord(setsProgram, recordId, { holdsMax: false }, macrocycleId)),
    );
    for (const result of undone) {
      if (result.status === 'rejected') {
        logClientError('updateLiftRecord', result.reason, { program: setsProgram, source: 'finish-max-reset-undo', ...context });
      }
    }
  }

  async function answer(row: MaxResetRow, accept: boolean) {
    const key = keyOf(row);
    const ops = maxOpsOf(row, program);
    busyRef.current = true;
    setBusy(key);
    setError(null);
    const fail = (op: string, err: unknown) => {
      // A hold's write went to the sets' program, which on a non-cycle workout isn't the max's.
      logClientError(op, err, {
        program: op === 'updateLiftRecord' ? setsProgram : program,
        source: 'finish-max-reset',
        ...ops.context,
        accept,
      });
      setError({
        key,
        accept,
        message: `Couldn't save your answer for ${shownName(row)}. Try again, or choose Not now.`,
      });
    };
    try {
      // The sets are held before the max is written: a max written over sets still read at the
      // macrocycle's end could move twice.
      const held = await Promise.allSettled(
        row.recordIds.map((recordId) => updateLiftRecord(setsProgram, recordId, { holdsMax: true }, macrocycleId)),
      );
      const holds = row.recordIds.filter((_, i) => held[i].status === 'fulfilled');
      const failed = held.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) {
        await release(holds, ops.context);
        fail('updateLiftRecord', failed.reason);
        return;
      }
      if (accept) {
        try {
          await ops.write();
        } catch (err) {
          // Undoing the holds under a max that did move would let the sets move it again at the
          // macrocycle's end, so read it back first. A write that landed is a saved answer.
          if (!(await maxWasWritten(ops, row, err))) {
            await release(holds, ops.context);
            fail(ops.writeOp, err);
            return;
          }
          logClientError(ops.writeOp, err, { program, source: 'finish-max-reset', ...ops.context, accept });
        }
      }
      setRows((prev) => prev.filter((r) => keyOf(r) !== key));
      onAnswered?.(row);
      setNotice(
        accept
          ? `${shownName(row)}'s training max is now ${weight(row.proposedMax)}.`
          : `${shownName(row)}'s training max stays ${weight(row.currentMax)}.`,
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
        aria-describedby={allAnswered ? undefined : `${id}-intro`}
      >
        <h2 id={`${id}-title`} ref={titleRef} tabIndex={-1} className={styles.title}>
          {allAnswered ? 'Your answers are saved' : 'Reset training maxes?'}
        </h2>
        {!allAnswered && (
          <p id={`${id}-intro`} className={styles.intro}>
            {intro ?? (
              <>
                {proposals.some((p) => p.complexId !== undefined)
                  ? 'You changed these lifts and complexes today.'
                  : 'You changed these lifts today.'}{' '}
                Choose whether each one&apos;s training max follows what you lifted. Either way, today&apos;s sets
                won&apos;t move the max again at the end of the macrocycle.
              </>
            )}
          </p>
        )}
        <p role="status" className={styles.notice}>
          {notice}
        </p>
        <ul className={rowStyles.list}>
          {rows.map((row) => (
            <li key={keyOf(row)} data-row={keyOf(row)} className={rowStyles.row} aria-label={shownName(row)}>
              <p className={rowStyles.text}>
                <strong>{shownName(row)}</strong>: {weight(row.currentMax)} → {weight(row.proposedMax)}.{' '}
                <span className={rowStyles.reason}>
                  {row.complexId !== undefined ? (
                    `Your heaviest round was at ${weight(row.topWeight)}.`
                  ) : (
                    <>
                      {row.targetHit
                        ? `You hit the target reps at ${weight(row.topWeight)}`
                        : `You missed the target reps at ${weight(row.topWeight)}`}
                      {row.bodyweight === undefined
                        ? '.'
                        : ` total, with ${weight(row.bodyweight.bodyWeight)} body weight and ${weight(
                            row.bodyweight.addedWeight,
                          )} added.`}
                    </>
                  )}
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
                  {busy === keyOf(row) ? 'Saving…' : `Yes, set ${weight(row.proposedMax)}`}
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
        {!allAnswered && (
          <div className={styles.footer}>
            <button type="button" className={styles.secondary} onClick={leave} disabled={busy !== null}>
              Not now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
