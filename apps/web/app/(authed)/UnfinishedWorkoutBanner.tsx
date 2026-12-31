'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { sameWorkout } from '@lifting-logbook/core';
import { unfinishedWorkoutMessage } from '@lifting-logbook/view-models';
import { syncTimerSettings, timerStorage } from '@/lib/timerSettings';
import { dismissReminder, isReminderDismissed, useReminderVersion } from '@/lib/unfinishedReminder';
import type { UnfinishedReminderWorkout } from '@/lib/unfinishedReminder';
import { readWorkoutInProgress, useWorkoutInProgressVersion } from '@/lib/workoutInProgress';
import styles from './UnfinishedWorkoutBanner.module.css';

/**
 * A banner under the nav, on every signed-in page, for a workout of the current macrocycle that has
 * logged sets but isn't finished (#3395): a link to it and Dismiss. Hidden on that workout's own
 * pages, while the "workout in progress" bar shows it, after Dismiss or Finish workout here, and
 * with the reminders switched off (Settings → Reminders), in this browser or on the server.
 */
export default function UnfinishedWorkoutBanner({ workout }: { workout: UnfinishedReminderWorkout }) {
  const pathname = usePathname();
  const dismissedVersion = useReminderVersion();
  const inProgressVersion = useWorkoutInProgressVersion();
  // Shown only once storage is read: the server has none, and the first render must match it.
  const [show, setShow] = useState(false);
  // The switch as the server has it: off on another device hides the banner here too. Undefined
  // until read, so a banner the server switch hides never shows first; null (offline, or no server
  // copy) leaves this browser's copy to decide.
  const [serverOn, setServerOn] = useState<boolean | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void syncTimerSettings().then((server) => {
      if (!cancelled) setServerOn(server ? server.reminders.on : null);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const href = `/macrocycle/${workout.macrocycleNum}/workout/${workout.workoutNum}`;

  useEffect(() => {
    let cancelled = false;
    const decide = async (): Promise<boolean> => {
      if (serverOn === undefined || isReminderDismissed(workout)) return false;
      const settings = await timerStorage.loadSettings();
      if (!settings.reminders.on || serverOn === false) return false;
      // The bar already links back to a workout whose timer is running.
      const inProgress = readWorkoutInProgress();
      const key = { program: workout.program, macrocycleNum: workout.macrocycleNum, workoutNum: workout.workoutNum };
      if (inProgress && sameWorkout(inProgress.workout, key) && (await timerStorage.loadRun(inProgress.workout)) !== null) {
        return false;
      }
      return true;
    };
    void decide().then((yes) => {
      if (!cancelled) setShow(yes);
    });
    return () => {
      cancelled = true;
    };
  }, [workout, dismissedVersion, inProgressVersion, pathname, serverOn]);

  const onOwnPage = pathname === href || pathname.startsWith(`${href}/`);
  if (!show || onOwnPage) return null;

  const message = unfinishedWorkoutMessage(workout.workoutNum);
  return (
    <aside aria-label="Unfinished workout" className={styles.banner}>
      <p className={styles.text}>
        {message}{' '}
        <Link href={href} className={styles.link}>
          Go to workout {workout.workoutNum}
        </Link>
      </p>
      <button
        type="button"
        className={styles.dismiss}
        onClick={() => {
          setShow(false);
          dismissReminder(workout);
          // The button goes with the banner: keep keyboard focus on the page, at its heading.
          const heading = document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('h1');
          if (heading) {
            if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
            heading.focus();
          }
        }}
      >
        Dismiss for this workout
      </button>
    </aside>
  );
}
