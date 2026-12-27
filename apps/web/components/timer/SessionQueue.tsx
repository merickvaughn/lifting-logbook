'use client';

import { memo } from 'react';
import { formatDuration, groupPlaceLabel, phaseSubject, queueRowDetail } from '@lifting-logbook/core';
import type { TimerPhase } from '@lifting-logbook/core';
import styles from './WorkoutTimerSheet.module.css';

interface Props {
  queue: readonly TimerPhase[];
  running: boolean;
  /** The run's phase index, `-1` when none runs. */
  activeIdx: number;
}

/**
 * The session queue: a row per phase, the current one marked. Shown in the timer sheet and in the
 * dock's column on a wide screen (#3067).
 *
 * Memoized: the timer re-renders its views five times a second, and building 40-60 list items on
 * each tick would redraw a list whose only change is which row is current.
 */
function SessionQueue({ queue, running, activeIdx }: Props) {
  if (queue.length === 0) {
    return <p className={styles.emptyQueue}>No timed sets — set a training max to see planned weights.</p>;
  }
  return (
    <ol className={styles.queue}>
      {queue.map((item, i) => {
        const state =
          !running ? ''
          : i < activeIdx ? styles.queueRowDone
          : i === activeIdx ? styles.queueRowCurrent
          : '';
        return (
          <li key={`${item.kind}-${i}`} className={`${styles.queueRow} ${state}`}>
            <span className={styles.queueLabel}>
              <span className={styles.queueKind} data-testid="queue-kind">
                {/* The phase's own name, as the dial and the docked bar show it (#1921). */}
                {item.label}
              </span>
              <span>
                {phaseSubject(item)}
                {queueRowDetail(item)}
                {item.kind !== 'rest' && groupPlaceLabel(item) ? ` · ${groupPlaceLabel(item)}` : ''}
              </span>
            </span>
            <span className={styles.queueDur} data-testid="queue-dur">
              {formatDuration(item.dur)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default memo(SessionQueue);
