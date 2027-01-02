// Reminders about a workout left unfinished, on a phone (#3440, the phone's half of #3395): local
// notifications scheduled with expo-notifications for the next morning and for the evening before
// the next scheduled workout, at the times Settings → Reminders keeps in the timer settings. They
// are scheduled hours ahead, when the app may be closed, so the running timer's heads-up (#3391)
// can't serve them. Each has a fixed identifier, so scheduling again replaces them and a finish,
// or turning reminders off, cancels them. What they say is the web notification's words.
import type { TimerReminders } from '@lifting-logbook/core';
import { unfinishedNotificationContent } from '@lifting-logbook/view-models';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { timerStorage } from './timerStorage';

/** The two reminders' identifiers: one of each at a time. */
export const REMINDER_IDS = { morning: 'workout-reminder-morning', evening: 'workout-reminder-evening' } as const;

/** Android's channel for them, which the lifter can turn off on its own in Android's settings. */
export const REMINDER_CHANNEL = 'workout-reminders';

/** Where a reminder's tap goes: the Workout tab, which carries on with the unfinished workout. */
export const REMINDER_URL = '/workout' as const;

/** The workout to remind about, as the Workout tab last showed it. */
export interface UnfinishedWorkoutState {
  workoutNum: number;
  /** Sets still to log; 0 leaves only Finish workout. */
  setsLeft: number;
  /** The next workout's day (`YYYY-MM-DD`) when the macrocycle has scheduled dates, else undefined. */
  nextScheduledDate?: string;
}

/** `HH:MM` on the local day `year`, `month` (1-based), `day`; a day past the month's end rolls over. */
function localAt(year: number, month: number, day: number, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hours, minutes);
}

/**
 * When the reminders go off, as of `now`: the morning one on the day after `now` at
 * `reminders.morning`; the evening one the day before `nextScheduledDate` at `reminders.evening`,
 * only with a scheduled date and while that moment is still ahead.
 */
export function reminderMoments(
  now: Date,
  reminders: Pick<TimerReminders, 'morning' | 'evening'>,
  nextScheduledDate?: string,
): { morning: Date; evening?: Date } {
  const morning = localAt(now.getFullYear(), now.getMonth() + 1, now.getDate() + 1, reminders.morning);
  if (nextScheduledDate === undefined) return { morning };
  const [year, month, day] = nextScheduledDate.split('-').map(Number);
  const evening = localAt(year, month, day - 1, reminders.evening);
  return evening.getTime() > now.getTime() ? { morning, evening } : { morning };
}

/** Cancels both reminders, scheduled or already shown. Never throws. */
export async function cancelWorkoutReminders(): Promise<void> {
  for (const id of Object.values(REMINDER_IDS)) {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
      await Notifications.dismissNotificationAsync(id);
    } catch (err) {
      console.warn('[reminders] cancel failed', id, err);
    }
  }
}

/**
 * Replaces the reminders with ones for `workout`, or only cancels them: with no unfinished
 * workout, or with reminders off. Never throws, so it can't stop the app leaving the front.
 */
export async function scheduleWorkoutReminders(
  workout: UnfinishedWorkoutState | null,
  reminders: TimerReminders,
  now: Date = new Date(),
): Promise<void> {
  await cancelWorkoutReminders();
  if (!workout || !reminders.on) return;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
        name: 'Unfinished workout reminders',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    const { title, body } = unfinishedNotificationContent(workout.workoutNum, workout.setsLeft);
    const moments = reminderMoments(now, reminders, workout.nextScheduledDate);
    for (const [which, date] of Object.entries(moments) as [keyof typeof REMINDER_IDS, Date][]) {
      await Notifications.scheduleNotificationAsync({
        identifier: REMINDER_IDS[which],
        content: { title, body, data: { url: REMINDER_URL } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: REMINDER_CHANNEL },
      });
    }
  } catch (err) {
    console.warn('[reminders] schedule failed', err);
  }
}

/** Whether a tapped notification is one of these reminders. */
export function isWorkoutReminder(identifier: string): boolean {
  return (Object.values(REMINDER_IDS) as string[]).includes(identifier);
}

/**
 * Schedules the reminders each time the app leaves the front (#3440), for `state` as it stands
 * then: the Workout tab's workout when it is started and not finished, else none, which cancels
 * them. `undefined` is a workout not read yet, when the reminders already scheduled are left as
 * they are. A run that ends in the background finds them scheduled already, as the app left the
 * front with the workout in the same state; one that ends in front is followed by the app leaving.
 */
export function useWorkoutReminders(state: UnfinishedWorkoutState | null | undefined): void {
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'background') return;
      const shown = latest.current;
      if (shown === undefined) return;
      timerStorage.loadSettings().then(
        (settings) => scheduleWorkoutReminders(shown, settings.reminders),
        (err: unknown) => console.warn('[reminders] settings read failed', err),
      );
    });
    return () => subscription.remove();
  }, []);
}

/** A tapped reminder opens the Workout tab, once the lifter is signed in (`ready`). */
export function useReminderTaps(ready: boolean): void {
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !response || !isWorkoutReminder(response.notification.request.identifier)) return;
    Notifications.clearLastNotificationResponse();
    router.navigate(REMINDER_URL);
  }, [ready, response]);
}
