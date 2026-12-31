// The reminder banner for a workout left unfinished (#3395): which workouts this browser has
// dismissed it for, and which were finished here since the page loaded.
//
// A dismissal is kept in localStorage, keyed by the day the workout's sets were first logged as
// well as its numbers: a macrocycle number is reused after the current macrocycle is deleted
// (macrocycle-generation.service.ts), and the new macrocycle's workout 3 is started on another day
// than the old one's, so dismissing one doesn't hide the other.
//
// A finish is kept in memory only. The banner's workout comes from the dashboard, read by the
// signed-in layout, which client navigation keeps; finishing here doesn't read it again, so the
// logger records the finish once the end mark is saved, and the banner hides at once. The next full
// load reads the end mark from the dashboard, which stays the truth: a finish whose end mark failed
// to save, or was cleared later, reminds again.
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
}

/** The banner's workout: its numbers and the day its sets were first logged (ISO 8601), if known. */
export interface UnfinishedReminderWorkout extends ReminderWorkout {
  startedOn?: string | undefined;
}

function workoutKey(workout: ReminderWorkout): string {
  return [workout.program, workout.macrocycleNum, workout.workoutNum].join(':');
}

export function reminderKey(workout: UnfinishedReminderWorkout): string {
  return [workoutKey(workout), workout.startedOn ?? ''].join(':');
}

const listeners = new Set<() => void>();
let version = 0;
const finishedHere = new Set<string>();

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function readDismissed(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(REMINDER_DISMISSED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return []; // Unreadable or blocked storage: nothing dismissed.
  }
}

/** Whether the banner was dismissed for `workout` here, or the workout was finished here. */
export function isReminderDismissed(workout: UnfinishedReminderWorkout): boolean {
  return finishedHere.has(workoutKey(workout)) || readDismissed().includes(reminderKey(workout));
}

/** Dismisses the banner for `workout`, in this browser, until another workout is left unfinished. */
export function dismissReminder(workout: UnfinishedReminderWorkout): void {
  const key = reminderKey(workout);
  const kept = readDismissed().filter((entry) => entry !== key);
  try {
    window.localStorage.setItem(REMINDER_DISMISSED_KEY, JSON.stringify([...kept, key].slice(-KEPT)));
  } catch {
    // Blocked or full: the banner still hides for this page's life, below.
  }
  changed();
}

/** Records that `workout`'s end mark was saved here, so the banner hides until the next load. */
export function markFinishedHere(workout: ReminderWorkout): void {
  finishedHere.add(workoutKey(workout));
  changed();
}

/** Forgets every finish recorded here. For tests: a page load starts with none. */
export function resetFinishedHere(): void {
  finishedHere.clear();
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

/** Changes at each dismissal or finish, here or in another tab, so the banner reads again. */
export function useReminderVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => 0);
}
