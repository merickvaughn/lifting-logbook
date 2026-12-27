'use client';

import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import { useFocusTimerPause } from '@/components/timer/useFocusTimerPause';
import { TIMER_LOGS_NOTHING_HERE, TIMER_LOGS_NOTHING_HINT, WORKOUT_FINISHED_LABEL } from '@/lib/useWorkoutTimer';
import styles from './detail.module.css';

/**
 * Asked before a restart discards the running session (#2311). The timer logs nothing, so it
 * says logged sets stay: a usability tester couldn't tell whether they would be lost.
 */
export const RESTART_CONFIRM =
  'Restart the timed workout? The session under way ends, and timing starts again from the first phase. Sets you have logged are kept.';

/** Said once, under the start (#3067): it was the timer page's footnote. */
export const TIMER_PERSIST_NOTE = 'Timers run on the clock, not the screen: lock your phone mid-rest and it keeps counting.';

interface Props {
  /**
   * On the logger, whose sets are right there to log (#3067); elsewhere the finished line points
   * to Start Logging.
   */
  onLogger?: boolean;
}

/**
 * The "start a timed session" control, on the workout's details page and on the logger (#3067),
 * with the plan's length, the way to the timer's settings, and a word on the lock screen.
 *
 * Renders nothing when there is nothing to time (no training max, so no planned
 * sets) rather than offering a button that would start an empty queue.
 */
export default function StartTimedWorkout({ onLogger = false }: Props) {
  const timer = useTimerRowState();
  // Starting sends focus to the bar's Pause (#2541): the lifter asked for the timer, and its
  // controls would otherwise be the whole rest of the page away by keyboard.
  const focusPause = useFocusTimerPause(timer?.running ?? false);

  if (!timer || timer.planSummary === null) return null;

  // Restarting throws away the session under way, paused or not, so it asks first (#2311).
  function start() {
    if (timer?.running && !window.confirm(RESTART_CONFIRM)) return;
    timer?.startSession();
    focusPause();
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
          {WORKOUT_FINISHED_LABEL}. {onLogger ? TIMER_LOGS_NOTHING_HERE : TIMER_LOGS_NOTHING_HINT}.
        </p>
      )}
      <p className={styles.timerHint}>
        <span>Timed plan: {timer.planSummary}</span>
        {/* Opens the timer's settings over the page; there is no timer page to go to (#3067). */}
        <button type="button" className={`${styles.timerSettings} focus-ring`} onClick={() => timer.openTimer('settings')}>
          Timer settings
        </button>
      </p>
      <p className={styles.timerNote}>{TIMER_PERSIST_NOTE}</p>
    </>
  );
}
