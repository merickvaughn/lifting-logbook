// The workout in progress, for the bar every signed-in page shows while a rest-timer run is
// active (#1785, docs/proposals/2026-12-10-workout-in-progress-bar.md).
//
// The workout pages that run the timer publish what the bar says: the workout's title, the page
// to return to, and when the current phase reaches zero. The bar can't work that out itself: the
// phase's length depends on the workout's lifts and the timer settings, which only those pages
// load. Whether a workout is in progress is still the timer run's to say: the bar shows a record
// only while `ll.timer.v1` holds a run for the same workout.
//
// Storage failures fail open (no bar), as the timer's own storage does (see timerSettings.ts).

import { useEffect, useSyncExternalStore } from 'react';
import { phaseEndedAt, phaseRemaining, sameWorkout } from '@lifting-logbook/core';
import type { TimerWorkoutKey } from '@lifting-logbook/core';
import type { UseWorkoutTimerResult } from './useWorkoutTimer';
import { TIMER_PARAM } from './timerParam';

/**
 * This page's path and query, less a link's timer ask (#3067): a link that started the run may
 * still be in the address when the run is written, and following it back must not ask again.
 */
function pageWithoutTimerAsk(): string {
  const params = new URLSearchParams(window.location.search);
  params.delete(TIMER_PARAM);
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}`;
}

export const WORKOUT_IN_PROGRESS_KEY = 'll.workoutInProgress.v1';

export interface WorkoutInProgress {
  /** The timer run's workout key: the record counts only while the run is this workout's. */
  workout: TimerWorkoutKey;
  /** What the workout's page calls it: "Workout 7 · Week 3". */
  title: string;
  /** The page to return to, path and query: the one the lifter left, or the workout's logger. */
  href: string;
  /** Epoch ms the current phase reaches zero, or `null` while paused. */
  endsAt: number | null;
  /** Seconds left in the current phase while paused (negative once over), else `null`. */
  pausedLeft: number | null;
}

const listeners = new Set<() => void>();
// The workouts whose timer a mounted page shows, one entry per mounted page: the bar hides for them.
const shown: TimerWorkoutKey[] = [];
let shownVersion = 0;

function notify(): void {
  shownVersion += 1;
  for (const listener of listeners) listener();
}

/** Calls `listener` when a page publishes, clears, shows or stops showing a workout's timer. */
export function subscribeWorkoutInProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isWorkoutKey(value: unknown): value is TimerWorkoutKey {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.program === 'string' &&
    typeof v.macrocycleNum === 'number' &&
    typeof v.workoutNum === 'number' &&
    (v.macrocycleId === undefined || typeof v.macrocycleId === 'string')
  );
}

/** The published record, or `null` when there is none or it can't be read. */
export function readWorkoutInProgress(): WorkoutInProgress | null {
  try {
    const raw = window.localStorage.getItem(WORKOUT_IN_PROGRESS_KEY);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const r = v as Record<string, unknown>;
    const time = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x));
    if (
      !isWorkoutKey(r.workout) ||
      typeof r.title !== 'string' ||
      typeof r.href !== 'string' ||
      // Only a path in this app, so a tampered record can't send the lifter elsewhere.
      !r.href.startsWith('/') ||
      r.href.startsWith('//') ||
      !time(r.endsAt) ||
      !time(r.pausedLeft)
    ) {
      return null;
    }
    return {
      workout: r.workout,
      title: r.title,
      href: r.href,
      endsAt: r.endsAt as number | null,
      pausedLeft: r.pausedLeft as number | null,
    };
  } catch {
    return null;
  }
}

/** Publishes the record, or deletes it for `null`, and tells the bar. */
export function writeWorkoutInProgress(record: WorkoutInProgress | null): void {
  try {
    if (record === null) window.localStorage.removeItem(WORKOUT_IN_PROGRESS_KEY);
    else window.localStorage.setItem(WORKOUT_IN_PROGRESS_KEY, JSON.stringify(record));
  } catch {
    // A full or disabled store: no bar, as for the timer itself.
  }
  notify();
}

/** Whether a mounted page shows `workout`'s timer, so the bar stays hidden. */
export function isWorkoutShown(workout: TimerWorkoutKey): boolean {
  return shown.some((key) => sameWorkout(key, workout));
}

/** Changes whenever a page starts or stops showing a workout's timer; for `useSyncExternalStore`. */
export function workoutInProgressVersion(): number {
  return shownVersion;
}

/** Re-renders on every publish and show, so the bar can re-read. */
export function useWorkoutInProgressVersion(): number {
  return useSyncExternalStore(subscribeWorkoutInProgress, workoutInProgressVersion, () => 0);
}

/**
 * Publishes the workout in progress from a page that runs its timer (#1785), and hides the bar
 * while the page is mounted. Rewrites the record when the phase or the pause changes, and deletes
 * it when the run ends. Nothing is written before the persisted run has been read, so a page that
 * mounts doesn't clear a run it hasn't loaded yet.
 */
export function usePublishWorkoutInProgress(
  timer: Pick<UseWorkoutTimerResult, 'hydrated' | 'run' | 'phase'>,
  workout: TimerWorkoutKey,
  title: string,
  /** The page to return to, when it isn't the address as it stands. */
  href?: string,
): void {
  useEffect(() => {
    shown.push(workout);
    notify();
    return () => {
      shown.splice(shown.indexOf(workout), 1);
      notify();
    };
  }, [workout]);

  const { hydrated, run, phase } = timer;
  useEffect(() => {
    if (!hydrated) return;
    if (run === null || phase === null) {
      // Only this workout's record: another workout's run is that workout's to end.
      const current = readWorkoutInProgress();
      if (current !== null && sameWorkout(current.workout, workout)) writeWorkoutInProgress(null);
      return;
    }
    const paused = run.pausedAt !== null;
    writeWorkoutInProgress({
      workout: run.workout,
      title,
      href: href ?? pageWithoutTimerAsk(),
      endsAt: paused ? null : phaseEndedAt(phase, run),
      pausedLeft: paused ? phaseRemaining(phase, run, Date.now()) : null,
    });
  }, [hydrated, run, phase, workout, title, href]);
}
