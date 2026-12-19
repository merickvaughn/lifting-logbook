'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { signedTime } from '@lifting-logbook/core';
import { focusMain } from '@/lib/focus-main';
import { timerStorage } from '@/lib/timerSettings';
import {
  WORKOUT_IN_PROGRESS_KEY,
  isWorkoutShown,
  readWorkoutInProgress,
  useWorkoutInProgressVersion,
} from '@/lib/workoutInProgress';
import type { WorkoutInProgress } from '@/lib/workoutInProgress';
import styles from './WorkoutInProgressBar.module.css';

/** "1:20 left", "+0:15 over" once the phase has run past zero, or "Paused". */
export function timeLeftLabel(record: WorkoutInProgress, now: number): string {
  if (record.endsAt === null) return 'Paused';
  const left = (record.endsAt - now) / 1000;
  return left < 0 ? `${signedTime(left, true)} over` : `${signedTime(left, false)} left`;
}

/**
 * The bar's link. Following it hides the bar only once the workout's page has mounted, too late for
 * `ScrollToTopOnNavigate`, so it hands its own focus to the page as it goes (#2513).
 */
function BarLink({ record, time }: { record: WorkoutInProgress; time: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const link = ref.current;
    return () => {
      if (document.activeElement === link) focusMain();
    };
  }, []);
  return (
    // Named outright: the spans' text runs together when read ("Workout 10:13 left").
    <Link ref={ref} href={record.href} className={styles.link} aria-label={`Back to ${record.title}, ${time}`}>
      <span className={styles.label}>In progress</span>
      <span className={styles.name}>{record.title}</span>
      <span className={styles.time}>{time}</span>
      <span className={styles.back} aria-hidden="true">
        →
      </span>
    </Link>
  );
}

/**
 * A slim bar under the nav, on every signed-in page, while a rest-timer run is active (#1785):
 * the workout's name and the time left in its current phase, linking back to the workout. Hidden
 * on a page that shows the workout's timer itself. See
 * docs/proposals/2026-12-10-workout-in-progress-bar.md.
 */
export default function WorkoutInProgressBar() {
  const pathname = usePathname();
  const version = useWorkoutInProgressVersion();
  const [record, setRecord] = useState<WorkoutInProgress | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Bumped by another tab's write, so the read below runs again.
  const [otherTab, setOtherTab] = useState(0);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === WORKOUT_IN_PROGRESS_KEY || event.key === null || event.key.startsWith('ll.timer')) {
        setOtherTab((n) => n + 1);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Read after mount, never during render: the server has no storage.
  useEffect(() => {
    let cancelled = false;
    const found = readWorkoutInProgress();
    if (found === null) {
      setRecord(null);
      return;
    }
    // In progress only while the timer still holds a run for this workout.
    void timerStorage.loadRun(found.workout).then((run) => {
      if (!cancelled) setRecord(run === null ? null : found);
    });
    return () => {
      cancelled = true;
    };
  }, [pathname, version, otherTab]);

  const ticking = record !== null && record.endsAt !== null;
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);

  if (record === null || isWorkoutShown(record.workout)) return null;

  const time = timeLeftLabel(record, now);
  return (
    <nav aria-label="Workout in progress" className={styles.bar}>
      <BarLink record={record} time={time} />
    </nav>
  );
}
