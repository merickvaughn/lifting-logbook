'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  MOVED_MAXES_ASKED,
  MOVE_LOGGED_WORKOUT_FAILED,
  USE_LOGGED_WORKOUT_HINT,
  USE_LOGGED_WORKOUT_LABEL,
  loggedWorkoutChoice,
  moveLoggedWorkoutConfirm,
} from '@lifting-logbook/view-models';
import { attachWorkout } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { openMovedWorkout } from '@/lib/movedWorkoutFlag';
import type { LoggedWorkout } from './loggedWorkouts';
import { useFormFocus } from './useFormFocus';
import styles from './SkipForm.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId: string;
  workoutNum: number;
  /** Newest first, each saying which macrocycle it belongs to now. */
  workouts: LoggedWorkout[];
}

/**
 * Use a workout you already logged (#2790): on an empty workout of the current macrocycle, moves
 * a non-cycle workout or another macrocycle's workout into it, for a lifter who started the
 * macrocycle on a past date and trained in the meantime. Every choice and the confirmation say
 * which macrocycle the workout belongs to now, as the owner asked.
 */
export default function UseLoggedWorkout({ program, macrocycleNum, macrocycleId, workoutNum, workouts }: Props) {
  const ids = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const { triggerRef, formRef, submitRef } = useFormFocus(open, error);

  async function move() {
    const source = workouts[chosen];
    if (!source) return;
    if (
!window.confirm(moveLoggedWorkoutConfirm(source, workoutNum, formatDay))
    ) {
      return;
    }
    setLoading(true);
    setError(null);
    setMessage('Moving the workout…');
    try {
      await attachWorkout(
        program,
        macrocycleNum,
        workoutNum,
        { sourceMacrocycleId: source.macrocycleId, sourceWorkoutNum: source.workoutNum },
        macrocycleId,
      );
      // The logger asks, per lift, whether its training max follows the moved sets (decision 2).
      // The form stays disabled while it opens: a second move would fail, the workout gone.
      openMovedWorkout(router, { macrocycleId, macrocycleNum, workoutNum });
    } catch (e) {
      logClientError('attachWorkout', e, { program, macrocycleNum, workoutNum });
      setMessage('');
      setLoading(false);
      if (followMovedMacrocycle(e)) return;
      setError(writeFailureMessage(e, MOVE_LOGGED_WORKOUT_FAILED));
    }
  }

  return (
    <>
      {open ? (
        <div ref={formRef} role="group" aria-label={USE_LOGGED_WORKOUT_LABEL} tabIndex={-1} className={styles.form}>
          <p id={`${ids}-hint`} className={styles.infoBox}>
            {`${USE_LOGGED_WORKOUT_HINT} ${MOVED_MAXES_ASKED}`}
          </p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${ids}-workout`}>
              Logged workout
            </label>
            <select
              id={`${ids}-workout`}
              className={styles.input}
              value={chosen}
              onChange={(e) => setChosen(Number(e.target.value))}
              aria-describedby={`${ids}-hint${error ? ` ${ids}-error` : ''}`}
              disabled={loading}
            >
              {workouts.map((w, i) => (
                <option key={`${w.macrocycleId}:${w.workoutNum}`} value={i}>
                  {loggedWorkoutChoice(w, formatDay)}
                </option>
              ))}
            </select>
          </div>
          {error && (
            <p id={`${ids}-error`} role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.cancel}
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              disabled={loading}
            >
              Cancel
            </button>
            <button ref={submitRef} type="button" className={styles.undo} onClick={() => void move()} disabled={loading}>
              Move into this workout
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
          {USE_LOGGED_WORKOUT_LABEL}
        </button>
      )}
      {/* Always on the page, so that a screen reader hears its text change. */}
      <p role="status" className={styles.status}>
        {message}
      </p>
    </>
  );
}
