// The reminder banner for a workout left unfinished (#3395): which workouts this browser has
// dismissed it for, or finished since the page loaded.
//
// The banner's workout comes from the dashboard, read once per visit by the signed-in layout,
// which client navigation keeps. Finishing a workout here doesn't load it again, so the logger
// records the workout as done here, and the banner hides at once. Another device reads it from the
// dashboard at its next visit.
//
// Storage failures read as nothing dismissed, and a failed write only forgets, as the timer's own
// storage does (see timerSettings.ts): no error log for a benign browser condition.

import { useSyncExternalStore } from 'react';

export const REMINDER_DISMISSED_KEY = 'll.reminder.dismissed.v1';
/** Enough for a macrocycle's worth of dismissals; the oldest go first. */
const KEPT = 50;

export interface ReminderWorkout {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  /** The macrocycle's stable id where known, so a new macrocycle's workout 3 isn't the old one's. */
  macrocycleId?: string | undefined;
}

export function reminderKey(workout: ReminderWorkout): string {
  return [workout.program, workout.macrocycleId ?? workout.macrocycleNum, workout.workoutNum].join(':');
}

const listeners = new Set<() => void>();
let version = 0;

function readDismissed(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(REMINDER_DISMISSED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return []; // Unreadable or blocked storage: nothing dismissed.
  }
}

/** Whether the banner was dismissed for `workout` here, or the workout finished here. */
export function isReminderDismissed(workout: ReminderWorkout): boolean {
  return readDismissed().includes(reminderKey(workout));
}

/** Dismisses the banner for `workout`, or records it finished: either way the banner hides. */
export function dismissReminder(workout: ReminderWorkout): void {
  const key = reminderKey(workout);
  const kept = readDismissed().filter((entry) => entry !== key);
  try {
    window.localStorage.setItem(REMINDER_DISMISSED_KEY, JSON.stringify([...kept, key].slice(-KEPT)));
  } catch {
    // Blocked or full: the banner still hides for this page's life, below.
  }
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === REMINDER_DISMISSED_KEY || event.key === null) {
      version += 1;
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Changes at each dismissal, here or in another tab, so the banner reads again. */
export function useReminderVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => 0);
}
