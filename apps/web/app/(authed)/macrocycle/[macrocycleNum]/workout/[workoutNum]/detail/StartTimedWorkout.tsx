'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import { TIMER_LOGS_NOTHING_HINT, WORKOUT_FINISHED_LABEL } from '@/lib/useWorkoutTimer';
import styles from './detail.module.css';

/**
 * Asked before a restart discards the running session (#2311). The timer logs nothing, so it
 * says logged sets stay: a usability tester couldn't tell whether they would be lost.
 */
export const RESTART_CONFIRM =
  'Restart the timed workout? The session under way ends, and timing starts again from the first phase. Sets you have logged are kept.';

interface Props {
  macrocycleNum: number;
  workoutNum: number;
}

/**
 * The "start a timed session" affordance on the workout-detail page.
 *
 * Renders nothing when there is nothing to time (no training max, so no planned
 * sets) rather than offering a button that would start an empty queue.
 */
export default function StartTimedWorkout({ macrocycleNum, workoutNum }: Props) {
  const timer = useTimerRowState();
  // Each start asks once for focus on the timer bar's Pause, which renders once the session runs.
  const [focusRequest, setFocusRequest] = useState(0);
  const running = timer?.running ?? false;

  // Starting sends focus to the bar's Pause (#2541): the lifter asked for the timer, and its
  // controls would otherwise be the whole rest of the page away by keyboard. Pause, not the bar's
  // primary action, so an Enter pressed out of habit can't skip a phase.
  useEffect(() => {
    if (focusRequest === 0 || !running) return;
    document.querySelector<HTMLElement>('[data-timer-pause]')?.focus();
    setFocusRequest(0);
  }, [focusRequest, running]);

  if (!timer || timer.planSummary === null) return null;

  // Restarting throws away the session under way, paused or not, so it asks first (#2311).
  function start() {
    if (timer?.running && !window.confirm(RESTART_CONFIRM)) return;
    timer?.startSession();
    setFocusRequest((n) => n + 1);
  }

  return (
    <>
      {/*
        `data-timer-start` marks this as the landing spot for focus when the
        expanded timer sheet closes because the session ended — at which point
        the dock control focus came from has already unmounted.
      */}
      <button
        type="button"
        data-timer-start
        className={`${styles.btnPrimary} focus-ring`}
        onClick={start}
      >
        ▶ {timer.running ? 'Restart timed workout' : 'Start timed workout'}
      </button>
      {/* The dock is gone once the last set is skipped or runs out, so the page says why (#1921). */}
      {timer.finished && (
        <p className={styles.timerHint} data-testid="timer-finished">
          {WORKOUT_FINISHED_LABEL}. {TIMER_LOGS_NOTHING_HINT}.
        </p>
      )}
      <p className={styles.timerHint}>
        <span>Timed plan: {timer.planSummary}</span>
        <Link href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/timer?tab=settings`}>Timer settings</Link>
      </p>
    </>
  );
}
