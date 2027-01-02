// Reminders about a workout left unfinished, on a phone (#3440): what is scheduled, when, and
// what cancels them. expo-notifications is mocked; the Workout tab runs against the stub API.
// spec: requirement-334
import { localToday } from '@lifting-logbook/core';
import { macrocycleWorkouts } from '@lifting-logbook/view-models/logger';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, SPECS, type WorkoutApi } from './workoutApi.stub';
import { nextScheduledDay } from './workout';
import {
  cancelWorkoutReminders,
  REMINDER_CHANNEL,
  REMINDER_IDS,
  reminderMoments,
  scheduleWorkoutReminders,
} from './lib/workoutReminders';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  scheduleNotificationAsync: jest.fn((request: { identifier: string }) => Promise.resolve(request.identifier)),
  cancelScheduledNotificationAsync: jest.fn(() => Promise.resolve()),
  dismissNotificationAsync: jest.fn(() => Promise.resolve()),
  useLastNotificationResponse: jest.fn(() => undefined),
  clearLastNotificationResponse: jest.fn(),
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
jest.mock('./components/timer/WorkoutTimerEntry', () => ({ WorkoutTimerEntry: () => null }));

const ON = { on: true, morning: '08:00', evening: '19:00' };
const scheduled = () => jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request);
const cancelled = () => jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls.map(([id]) => id);

beforeEach(() => {
  jest.mocked(Notifications.scheduleNotificationAsync).mockClear();
  jest.mocked(Notifications.cancelScheduledNotificationAsync).mockClear();
  jest.mocked(Notifications.dismissNotificationAsync).mockClear();
});

describe('when the reminders go off (#3440)', () => {
  const now = new Date(2027, 0, 5, 18, 30); // Tuesday 5 January, 18:30.

  it('reminds the next morning at the morning time', () => {
    expect(reminderMoments(now, ON).morning).toEqual(new Date(2027, 0, 6, 8, 0));
  });

  it('reminds the evening before the next scheduled workout at the evening time', () => {
    expect(reminderMoments(now, ON, '2027-01-08').evening).toEqual(new Date(2027, 0, 7, 19, 0));
  });

  it('reminds this evening for a workout tomorrow, and rolls over a month end', () => {
    expect(reminderMoments(now, ON, '2027-01-06').evening).toEqual(new Date(2027, 0, 5, 19, 0));
    expect(reminderMoments(new Date(2027, 0, 31, 9, 0), ON).morning).toEqual(new Date(2027, 1, 1, 8, 0));
  });

  it('has no evening reminder once its moment has passed, or with no scheduled date', () => {
    expect(reminderMoments(new Date(2027, 0, 5, 19, 30), ON, '2027-01-06').evening).toBeUndefined();
    expect(reminderMoments(now, ON).evening).toBeUndefined();
  });

  it('takes the next workout still to come, and none without scheduled dates', () => {
    const today = localToday();
    const dashboard = {
      program: 'custom:p1',
      macrocycleStartDate: today,
      weeks: [],
      dateOverrides: {},
      loggedDates: {},
      skippedWorkoutNums: [],
      completedWorkoutNums: [1],
    };
    expect(nextScheduledDay(dashboard, SPECS, today)).toBeUndefined();
    const scheduledDashboard = { ...dashboard, weeks: [{ week: 1, workouts: [] }] as never[] };
    const expected = macrocycleWorkouts(scheduledDashboard, SPECS, today).find((w) => w.date > today)?.date;
    expect(expected).toBeDefined();
    expect(nextScheduledDay(scheduledDashboard, SPECS, today)).toBe(expected);
  });
});

describe('scheduling and cancelling them (#3440)', () => {
  const now = new Date(2027, 0, 5, 18, 30);

  it('schedules both with fixed identifiers, date triggers and the web notification’s words', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3, nextScheduledDate: '2027-01-08' }, ON, now);
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(REMINDER_CHANNEL, expect.anything());
    expect(scheduled()).toEqual([
      {
        identifier: REMINDER_IDS.morning,
        content: { title: "Workout 4 isn't finished.", body: '3 sets are left to log. Tap to go back to it.', data: { url: '/workout' } },
        trigger: { type: 'date', date: new Date(2027, 0, 6, 8, 0), channelId: REMINDER_CHANNEL },
      },
      {
        identifier: REMINDER_IDS.evening,
        content: { title: "Workout 4 isn't finished.", body: '3 sets are left to log. Tap to go back to it.', data: { url: '/workout' } },
        trigger: { type: 'date', date: new Date(2027, 0, 7, 19, 0), channelId: REMINDER_CHANNEL },
      },
    ]);
    // What was scheduled before goes first, so there is one of each.
    expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
  });

  it('says Finish workout is left when every set is logged', async () => {
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 0 }, ON, now);
    expect(scheduled()).toHaveLength(1);
    expect(scheduled()[0]?.content.body).toBe('Every set is logged. Tap to go back and finish it.');
  });

  it('schedules none with reminders off, and cancels what was scheduled', async () => {
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3 }, { ...ON, on: false }, now);
    expect(scheduled()).toEqual([]);
    expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
  });

  it('cancels both, scheduled or shown', async () => {
    await cancelWorkoutReminders();
    expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledTimes(2);
  });

  it('never throws when scheduling fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.mocked(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error('no'));
    await expect(scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3 }, ON, now)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[reminders] schedule failed', expect.any(Error));
    warn.mockRestore();
  });
});

describe('the Workout tab schedules them when the app leaves the front (#3440)', () => {
  const realFetch = global.fetch;
  let api: WorkoutApi;
  const listeners = new Set<(state: string) => void>();
  const tell = (state: string) => [...listeners].forEach((listener) => listener(state));

  beforeEach(() => {
    api = install();
    api.pullUp = false;
    listeners.clear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
      if (event !== 'change') return { remove: () => {} };
      const heard = listener as (state: string) => void;
      listeners.add(heard);
      return { remove: () => listeners.delete(heard) };
    });
  });
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  async function show() {
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
  }
  const squatSet = (n: number) => within(screen.getByTestId(`set-row-Squat-Set ${n}`));

  it('schedules a reminder for a started workout, with its sets left', async () => {
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '5');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText(/Logged/);
    act(() => tell('background'));
    await waitFor(() => expect(scheduled()).toHaveLength(1));
    expect(scheduled()[0]?.identifier).toBe(REMINDER_IDS.morning);
    expect(scheduled()[0]?.content.title).toBe("Workout 1 isn't finished.");
    expect(scheduled()[0]?.content.body).toMatch(/sets? (is|are) left to log/);
  });

  it('schedules none for a workout not started, and cancels any left', async () => {
    await show();
    act(() => tell('background'));
    await waitFor(() => expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]));
    expect(scheduled()).toEqual([]);
  });

  it('cancels them once the workout is finished', async () => {
    api.squatSets = [1, 2, 3].map((n) => ({ id: `s${n}`, setNum: n, weight: 300, reps: 5, amrap: false, notes: '' }));
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    await screen.findByRole('header', { name: 'Workout 2 · Week 1' });
    expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
    expect(scheduled()).toEqual([]);
  });
});
