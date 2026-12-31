'use client';

import { useEffect, useRef } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import {
  formatWarmUpWeight,
  occurrenceKey,
  setKey,
  type LiftData,
  type LoggedSet,
} from '@lifting-logbook/view-models';
import styles from './WorkoutLogger.module.css';

function OverviewRow({
  lift,
  name,
  bodyWeight,
  loggedSets,
  unit,
  onGoTo,
}: {
  lift: LiftData;
  name: string;
  bodyWeight: number | null;
  loggedSets: ReadonlyMap<string, LoggedSet>;
  unit: WeightUnit;
  onGoTo: () => void;
}) {
  const logged = lift.workingSets.filter((ws) =>
    loggedSets.has(setKey(lift, ws.setNum)),
  ).length;
  const total = lift.workingSets.length;
  const firstWarmUp = lift.warmUpSets[0];
  return (
    <li className={styles.overviewRow}>
      <div className={styles.overviewRowHeader}>
        <strong className={styles.overviewLiftName}>{name}</strong>
        {lift.focus && <span className={styles.focusTag}>Focus · {lift.focus.area}</span>}
        <span className={styles.overviewProgress}>
          {logged}/{total} sets
        </span>
        <button className={styles.goToBtn} type="button" onClick={onGoTo}>
          {logged === total ? 'Review' : logged > 0 ? 'Resume' : 'Go to'}
        </button>
      </div>
      {/* The activation before the first set, as the lift's own view names it (#3067). */}
      {lift.activation && <p className={styles.overviewWarmUp}>Activation: {lift.activation}</p>}
      {firstWarmUp && (
        <p className={styles.overviewWarmUp}>
          Warm-up:{' '}
          {formatWarmUpWeight(
            firstWarmUp.totalLoad,
            bodyWeight,
            lift.isBodyweightComponent,
            unit,
          )}{' '}
          × {firstWarmUp.reps}
          {lift.warmUpSets.length > 1 ? ` (+${lift.warmUpSets.length - 1} more)` : ''}
        </p>
      )}
    </li>
  );
}

/**
 * The workout at a glance: each lift's progress, with a link back to it. `lifts` are as the logger
 * shows them, without the sets dropped today. `children` follow the list (Finish workout).
 */
export default function WorkoutOverview({
  workoutNum,
  dayLabel,
  lifts,
  liftName,
  bodyWeight,
  loggedSets,
  unit,
  onClose,
  onGoTo,
  backLink,
  focusTitle = false,
  children,
}: {
  workoutNum: number;
  /** "Week 1, Day 1", after the title, for a workout with a program day (#1848). */
  dayLabel?: string;
  lifts: readonly LiftData[];
  /** What to show a stored `lift` as, which can be an id (#1760). */
  liftName: (lift: string) => string;
  bodyWeight: number | null;
  loggedSets: ReadonlyMap<string, LoggedSet>;
  unit: WeightUnit;
  onClose: () => void;
  onGoTo: (liftIdx: number) => void;
  /** The way back to the workout's details page, above the title (#2514). */
  backLink: React.ReactNode;
  /** Focus the title rather than ✕: the logger opened this by itself after the last set (#3393). */
  focusTitle?: boolean;
  children?: React.ReactNode;
}) {
  // The button that opened this is gone, and focus with it (#2512).
  const closeButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // `focusTitle` holds while the view is open, so this runs once, as it opens.
  useEffect(() => {
    if (!focusTitle) return closeButton.current?.focus();
    // Opened from low on the page, where the last set was: start at the top, so the header isn't left
    // under the app bar.
    document.scrollingElement?.scrollTo?.(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [focusTitle]);

  return (
    <div className={styles.container}>
      {backLink}
      <header className={styles.header}>
        <h1 ref={title} className={styles.screenTitle} tabIndex={-1} data-overview-title>
          Workout {workoutNum}
          {dayLabel && <span className={styles.screenDay}> · {dayLabel}</span>}
        </h1>
        <button
          ref={closeButton}
          className={styles.viewToggle}
          type="button"
          aria-label="Switch to per-lift view"
          onClick={onClose}
        >
          ✕
        </button>
      </header>
      <ul className={styles.overviewList}>
        {lifts.map((lift, i) => (
          <OverviewRow
            key={occurrenceKey(lift)}
            lift={lift}
            name={liftName(lift.lift)}
            bodyWeight={bodyWeight}
            loggedSets={loggedSets}
            unit={unit}
            onGoTo={() => onGoTo(i)}
          />
        ))}
      </ul>
      {children}
    </div>
  );
}
