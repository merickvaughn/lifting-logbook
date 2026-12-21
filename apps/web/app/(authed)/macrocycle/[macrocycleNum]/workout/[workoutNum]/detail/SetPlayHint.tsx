'use client';

import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import styles from './detail.module.css';

/** What a set's ▶ does, in words. */
export const SET_PLAY_HINT = 'on a set starts the timer from that set.';
/** What a screen reader says in place of the ▶, which matches the start of each button's name. */
export const SET_PLAY_SPOKEN = 'The Start timer button';

/**
 * Says once, above the lifts, what a set's ▶ does (#2575): the button is a bare symbol, and a
 * usability tester had to guess. Shown only where the ▶ appears, inside a timer with sets to time;
 * once per page, not per list, since a focus workout renders a list per group.
 */
export default function SetPlayHint() {
  const timer = useTimerRowState();
  if (timer === null || timer.planSummary === null) return null;
  return (
    <p className={styles.setPlayHint}>
      <span aria-hidden="true">▶</span>
      <span className={styles.srOnly}>{SET_PLAY_SPOKEN}</span> <span>{SET_PLAY_HINT}</span>
    </p>
  );
}
