'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { rescheduleWorkout } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { useFormFocus } from './useFormFocus';
import styles from './RescheduleForm.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  currentDate: string;
}

export default function RescheduleForm({ program, macrocycleNum, macrocycleId, workoutNum, currentDate }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [newDate, setNewDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const { triggerRef, formRef, submitRef } = useFormFocus(open, error);

  async function handleMove() {
    if (!newDate) return;
    setLoading(true);
    setError(null);
    try {
      await rescheduleWorkout(program, macrocycleNum, workoutNum, newDate, macrocycleId);
      setOpen(false);
      setNewDate('');
      // The date at the top of the page is the old one until the refresh lands.
      setMessage(`Workout moved to ${newDate}.`);
      router.refresh();
    } catch (err) {
      logClientError('rescheduleWorkout', err, { program, macrocycleNum, workoutNum });
      if (followMovedMacrocycle(err)) return;
      setError(writeFailureMessage(err, 'Failed to reschedule. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {open ? (
        <div ref={formRef} role="group" aria-label="Reschedule workout" tabIndex={-1} className={styles.form}>
          <p className={styles.infoBox}>
            Move this workout to a different day. Lifts stay the same.
          </p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="current-date">
              Current date
            </label>
            <input
              id="current-date"
              type="text"
              value={currentDate}
              readOnly
              className={styles.inputReadOnly}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="new-date">
              New date
            </label>
            <input
              id="new-date"
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className={styles.input}
              aria-describedby={error ? 'reschedule-error' : undefined}
            />
          </div>
          {error && (
            <p id="reschedule-error" role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.cancel}
              onClick={() => {
                setOpen(false);
                setNewDate('');
                setError(null);
              }}
              disabled={loading}
            >
              Cancel
            </button>
            <button
              ref={submitRef}
              type="button"
              className={styles.move}
              onClick={handleMove}
              disabled={!newDate || loading}
            >
              {loading ? 'Moving…' : 'Move'}
            </button>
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
          📅 Reschedule
        </button>
      )}
      {/* Always on the page, so that a screen reader hears its text change. */}
      <p role="status" className={styles.status}>
        {message}
      </p>
    </>
  );
}
