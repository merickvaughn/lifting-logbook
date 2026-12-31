'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SKIP_REASON_LABELS } from '@lifting-logbook/core';
import type { SkipReason } from '@lifting-logbook/types';
import { SKIP_REASONS, isSkipReason } from '@lifting-logbook/types/values';
import { skipWorkout, unskipWorkout } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { useFormFocus } from './useFormFocus';
import styles from './SkipForm.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  skipped: boolean;
}

export default function SkipForm({ program, macrocycleNum, macrocycleId, workoutNum, skipped }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonCode, setReasonCode] = useState<SkipReason | ''>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const { triggerRef, formRef, submitRef } = useFormFocus(open, error);

  async function handleSkip() {
    setLoading(true);
    setError(null);
    try {
      const note = reason.trim();
      await skipWorkout(
        program,
        macrocycleNum,
        workoutNum,
        { ...(note ? { reason: note } : {}), ...(reasonCode ? { reasonCode } : {}) },
        macrocycleId,
      );
      setOpen(false);
      setReason('');
      setReasonCode('');
      setMessage('Workout skipped.');
      router.refresh();
    } catch (e) {
      logClientError('skipWorkout', e, { program, macrocycleNum, workoutNum });
      if (followMovedMacrocycle(e)) return;
      setError(writeFailureMessage(e, 'Failed to skip workout. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  async function handleUnskip() {
    setLoading(true);
    setError(null);
    try {
      await unskipWorkout(program, macrocycleNum, workoutNum, macrocycleId);
      setOpen(false);
      setMessage('Skip undone.');
      router.refresh();
    } catch (e) {
      logClientError('unskipWorkout', e, { program, macrocycleNum, workoutNum });
      if (followMovedMacrocycle(e)) return;
      setError(writeFailureMessage(e, 'Failed to undo skip. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {open ? (
        <div ref={formRef} role="group" aria-label={skipped ? 'Undo skip' : 'Skip workout'} tabIndex={-1} className={styles.form}>
          {skipped ? (
            <p className={styles.infoBox}>
              The workout will go back to Upcoming, or to Missed if its day has passed. Any reason you gave is removed.
            </p>
          ) : (
            <>
              <p className={styles.infoBox}>
                The dashboard will show this workout as skipped. It won’t count as done in your progress.
              </p>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="skip-reason-code">
                  Reason <span className={styles.optional}>(optional)</span>
                </label>
                <select
                  id="skip-reason-code"
                  value={reasonCode}
                  onChange={(e) => setReasonCode(isSkipReason(e.target.value) ? e.target.value : '')}
                  className={styles.input}
                  aria-describedby="skip-reason-hint"
                >
                  <option value="">No reason</option>
                  {SKIP_REASONS.map((code) => (
                    <option key={code} value={code}>
                      {SKIP_REASON_LABELS[code]}
                    </option>
                  ))}
                </select>
                <p id="skip-reason-hint" className={styles.hint}>
                  Injury, excessive fatigue and illness still count as missed, but History shows them apart.
                </p>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="skip-reason">
                  Note <span className={styles.optional}>(optional)</span>
                </label>
                <input
                  id="skip-reason"
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className={styles.input}
                  placeholder="e.g. Tweaked a knee warming up"
                  maxLength={500}
                  aria-describedby={error ? 'skip-error' : undefined}
                />
              </div>
            </>
          )}
          {error && (
            <p id="skip-error" role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.cancel}
              onClick={() => {
                setOpen(false);
                setReason('');
                setReasonCode('');
                setError(null);
              }}
              disabled={loading}
            >
              Cancel
            </button>
            {skipped ? (
              <button
                ref={submitRef}
                type="button"
                className={styles.undo}
                onClick={handleUnskip}
                disabled={loading}
              >
                {loading ? 'Undoing…' : 'Undo Skip'}
              </button>
            ) : (
              <button
                ref={submitRef}
                type="button"
                className={styles.skip}
                onClick={handleSkip}
                disabled={loading}
              >
                {loading ? 'Skipping…' : 'Skip Workout'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          onClick={() => {
            setMessage('');
            setOpen(true);
          }}
        >
          {skipped ? '↩ Undo Skip' : '⊘ Mark as Skipped'}
        </button>
      )}
      {/* Always on the page, so that a screen reader hears its text change. */}
      <p role="status" className={styles.status}>
        {message}
      </p>
    </>
  );
}
