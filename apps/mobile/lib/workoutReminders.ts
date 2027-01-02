// Reminders about a workout left unfinished, on a phone (#3440, the phone's half of #3395): local
// notifications scheduled with expo-notifications for the next morning and for the evening before
// the next scheduled workout, at the times Settings → Reminders keeps in the timer settings. They
// are scheduled hours ahead, when the app may be closed, so the running timer's heads-up (#3391)
// can't serve them. Each has a fixed identifier, so scheduling again replaces it and a finish, or
// turning reminders off, cancels it. What they say is the web notification's words.
import { isReminderTime, type TimerReminders } from '@lifting-logbook/core';
import { unfinishedNotificationContent } from '@lifting-logbook/view-models';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { timerStorage } from './timerStorage';

/** The two reminders' identifiers: one of each at a time. */
export const REMINDER_IDS = { morning: 'workout-reminder-morning', evening: 'workout-reminder-evening' } as const;
type Which = keyof typeof REMINDER_IDS;

/** Android's channel for them, which the lifter can turn off on its own in Android's settings. */
export const REMINDER_CHANNEL = 'workout-reminders';

/** Where a reminder's tap goes: the Workout tab, which carries on with the unfinished workout. */
export const REMINDER_URL = '/workout' as const;

/** The workout to remind about, as the Workout tab last showed it. */
export interface UnfinishedWorkoutState {
  workoutNum: number;
  /** Sets still to log; 0 leaves only Finish workout, or a complex's rounds. */
  setsLeft: number;
  /** It has a complex, whose rounds the set count doesn't cover. */
  hasComplex?: boolean;
  /** The next workout's day (`YYYY-MM-DD`) when the macrocycle has scheduled dates, else undefined. */
  nextScheduledDate?: string;
}

/** `HH:MM` on the local day `year`, `month` (1-based), `day`; a day past the month's end rolls over. */
function localAt(year: number, month: number, day: number, time: string): Date | undefined {
  if (!isReminderTime(time)) return undefined;
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hours, minutes);
}

/**
 * When the reminders go off, as of `now`: the morning one on the day after `now` at
 * `reminders.morning`; the evening one the day before `nextScheduledDate` at `reminders.evening`,
 * only with a scheduled date and while that moment is still ahead. A time that isn't `HH:MM` has none.
 */
export function reminderMoments(
  now: Date,
  reminders: Pick<TimerReminders, 'morning' | 'evening'>,
  nextScheduledDate?: string,
): Partial<Record<Which, Date>> {
  const moments: Partial<Record<Which, Date>> = {};
  const morning = localAt(now.getFullYear(), now.getMonth() + 1, now.getDate() + 1, reminders.morning);
  if (morning) moments.morning = morning;
  if (nextScheduledDate !== undefined) {
    const [year, month, day] = nextScheduledDate.split('-').map(Number);
    const evening = localAt(year, month, day - 1, reminders.evening);
    if (evening && evening.getTime() > now.getTime()) moments.evening = evening;
  }
  return moments;
}

/** What the reminders say: the web notification's words, without a count a complex's rounds escape. */
export function reminderContent(workout: UnfinishedWorkoutState): { title: string; body: string } {
  const content = unfinishedNotificationContent(workout.workoutNum, workout.setsLeft);
  return workout.setsLeft === 0 && workout.hasComplex ? { ...content, body: 'Tap to go back and finish it.' } : content;
}

// Every reminder change runs in turn, so a schedule started earlier can't land after a cancel.
let queue: Promise<void> = Promise.resolve();
function inTurn(operation: () => Promise<void>): Promise<void> {
  queue = queue.then(operation, operation);
  return queue;
}

async function cancelOne(which: Which): Promise<void> {
  const id = REMINDER_IDS[which];
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
    await Notifications.dismissNotificationAsync(id);
  } catch (err) {
    console.warn('[reminders] cancel failed', id, err);
  }
}

/** Cancels both reminders, scheduled or already shown. Never throws. */
export function cancelWorkoutReminders(): Promise<void> {
  return inTurn(async () => {
    await cancelOne('morning');
    await cancelOne('evening');
  });
}

let channelMade = false;
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android' || channelMade) return;
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
    name: 'Unfinished workout reminders',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  channelMade = true;
}

async function setReminders(workout: UnfinishedWorkoutState | null, reminders: TimerReminders, now: Date): Promise<void> {
  const due = workout && reminders.on ? workout : null;
  const moments = due ? reminderMoments(now, reminders, due.nextScheduledDate) : {};
  for (const which of Object.keys(REMINDER_IDS) as Which[]) {
    const date = moments[which];
    // Only where the time is used: the evening one needs a next scheduled workout.
    const used = which === 'morning' || due?.nextScheduledDate !== undefined;
    if (due && used && !isReminderTime(reminders[which])) console.warn('[reminders] time not HH:MM, skipped', which, reminders[which]);
    if (!due || date === undefined) {
      await cancelOne(which);
      continue;
    }
    try {
      await ensureChannel();
      const { title, body } = reminderContent(due);
      await Notifications.scheduleNotificationAsync({
        identifier: REMINDER_IDS[which],
        content: { title, body, data: { url: REMINDER_URL } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: REMINDER_CHANNEL },
      });
    } catch (err) {
      console.warn('[reminders] schedule failed', REMINDER_IDS[which], err);
    }
  }
}

/**
 * Sets the reminders for `workout`: each one due is scheduled under its identifier, replacing the
 * one before, and one not due is cancelled. With no unfinished workout, or reminders off, both are
 * cancelled. Each reminder fails on its own, logged; this never throws, so it can't stop the app
 * leaving the front. The app sets them through `updateWorkoutReminders`, which reads the settings
 * first; this is the seam the tests set them through with the settings given.
 */
export function scheduleWorkoutReminders(
  workout: UnfinishedWorkoutState | null,
  reminders: TimerReminders,
  now: Date = new Date(),
): Promise<void> {
  return inTurn(() => setReminders(workout, reminders, now));
}

/**
 * Sets the reminders as `scheduleWorkoutReminders` does, with the settings read in its turn, so a
 * cancel queued before it (a finish, or reminders turned off) runs first and its answer is read.
 * The workout is `current()` as it stands once the settings are read, so a set saved or a finish
 * that lands meanwhile is what they're set for; `undefined` leaves them as they are. Never throws.
 */
export function updateWorkoutReminders(current: () => UnfinishedWorkoutState | null | undefined): Promise<void> {
  return inTurn(async () => {
    let reminders: TimerReminders;
    try {
      reminders = (await timerStorage.loadSettings()).reminders;
    } catch (err) {
      console.warn('[reminders] settings read failed', err);
      return;
    }
    const workout = current();
    if (workout !== undefined) await setReminders(workout, reminders, new Date());
  });
}

/** Whether a tapped notification is one of these reminders. */
export function isWorkoutReminder(identifier: string): boolean {
  return (Object.values(REMINDER_IDS) as string[]).includes(identifier);
}

/** Whether the phone lets the app show these reminders: Android 13's permission, or none to ask. */
export type ReminderPermission = 'granted' | 'denied' | 'undetermined';

/** expo's status as one of these: anything but an answer reads as not answered yet. */
function permissionOf(status: string): ReminderPermission {
  return status === 'granted' || status === 'denied' ? status : 'undetermined';
}

export async function reminderPermission(): Promise<ReminderPermission> {
  try {
    return permissionOf((await Notifications.getPermissionsAsync()).status);
  } catch (err) {
    console.warn('[reminders] permission read failed', err);
    return 'undetermined';
  }
}

/** Asks Android's permission when it hasn't been answered yet; answers what stands. Never throws. */
export async function askReminderPermission(): Promise<ReminderPermission> {
  const now = await reminderPermission();
  if (now !== 'undetermined') return now;
  try {
    return permissionOf((await Notifications.requestPermissionsAsync()).status);
  } catch (err) {
    console.warn('[reminders] permission ask failed', err);
    return 'undetermined';
  }
}

/**
 * Keeps the reminders in step with the Workout tab (#3440). Each time the app leaves the front,
 * they are set for `state` as it stands, when the workout was read during this visit: the tab's
 * workout, started and not finished, else none, which cancels them. `undefined` (not read yet), or a
 * workout from an earlier visit not read again since, leaves them as they are, so a workout finished
 * elsewhere isn't pushed on to another morning. `read` is the tab's read result: a new one marks the
 * workout as read this visit, where a set saved alone doesn't. A change that lands with the app in
 * the background, a set's save coming back for one, sets them again. A run that ends in the
 * background finds them set already, as the app left the front with the workout as it is; one that
 * ends in front is followed by the app leaving. The first time a workout is started, Android's
 * permission is asked if it hasn't been answered, with reminders on.
 */
export function useWorkoutReminders(state: UnfinishedWorkoutState | null | undefined, read: unknown): void {
  const latest = useRef(state);
  latest.current = state;
  // Read during this visit: set by each new read, cleared when the app comes back to the front.
  const fresh = useRef(false);
  useEffect(() => {
    fresh.current = true;
  }, [read]);
  // What the reminders are set for once the settings are read: nothing from a stale visit.
  const current = useCallback(() => (fresh.current ? latest.current : undefined), []);
  useEffect(() => {
    if (state === undefined || !fresh.current || AppState.currentState !== 'background') return;
    void updateWorkoutReminders(current);
  }, [state, current]);
  const started = state !== undefined && state !== null;
  useEffect(() => {
    if (!started) return;
    timerStorage.loadSettings().then(
      (settings) => {
        if (settings.reminders.on) void askReminderPermission();
      },
      (err: unknown) => console.warn('[reminders] settings read failed', err),
    );
  }, [started]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        fresh.current = false;
        return;
      }
      if (next !== 'background') return;
      if (latest.current === undefined || !fresh.current) return;
      void updateWorkoutReminders(current);
    });
    return () => subscription.remove();
  }, [current]);
}

/**
 * A tapped reminder opens the Workout tab, once the lifter is signed in (`ready`). A reminder due
 * with the app in front shows too: without a handler, expo-notifications drops it unseen, and the
 * lifter may be on another tab.
 */
export function useReminderTaps(ready: boolean): void {
  useEffect(() => {
    Notifications.setNotificationHandler({
      handleNotification: (notification) => {
        const show = isWorkoutReminder(notification.request.identifier);
        return Promise.resolve({ shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false });
      },
    });
  }, []);
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !response || !isWorkoutReminder(response.notification.request.identifier)) return;
    Notifications.clearLastNotificationResponse();
    router.navigate(REMINDER_URL);
  }, [ready, response]);
}
