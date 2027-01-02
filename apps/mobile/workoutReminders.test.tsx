// Reminders about a workout left unfinished, on a phone (#3440): what is scheduled, when, and
// what cancels them. expo-notifications is the shared stand-in (`__mocks__/expo-notifications.ts`);
// the Workout tab runs against the stub API.
// spec: requirement-334
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, type WorkoutApi } from './workoutApi.stub';
import { nextScheduledDay } from './workout';
import {
  cancelWorkoutReminders,
  REMINDER_CHANNEL,
  REMINDER_IDS,
  reminderMoments,
  reminderPermission,
  scheduleWorkoutReminders,
  useReminderTaps,
} from './lib/workoutReminders';
import { timerStorage } from './lib/timerStorage';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
jest.mock('./components/timer/WorkoutTimerEntry', () => ({ WorkoutTimerEntry: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handles, typed
const mock = require('expo-notifications') as typeof import('./__mocks__/expo-notifications');

const ON = { on: true, morning: '08:00', evening: '19:00' };
const scheduled = () => jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request);
const cancelled = () => jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls.map(([id]) => id);
const WORDS = { title: "Workout 4 isn't finished.", body: '3 sets are left to log. Tap to go back to it.', data: { url: '/workout' } };

beforeEach(() => mock.resetNotifications());
afterEach(() => jest.restoreAllMocks());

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

  it('has no reminder for a time that is not HH:MM', () => {
    expect(reminderMoments(now, { morning: '8', evening: '19:00' }, '2027-01-08')).toEqual({ evening: new Date(2027, 0, 7, 19, 0) });
  });

  it('takes the next workout still to come after today, and none without scheduled dates', () => {
    const workouts = [
      { workoutNum: 1, week: 1, date: '2027-01-04', status: 'completed' as const },
      { workoutNum: 2, week: 1, date: '2027-01-05', status: 'missed' as const },
      { workoutNum: 3, week: 1, date: '2027-01-06', status: 'upcoming' as const },
      { workoutNum: 4, week: 1, date: '2027-01-07', status: 'skipped' as const },
      { workoutNum: 5, week: 2, date: '2027-01-08', status: 'upcoming' as const },
    ];
    // Today's workout 3 is not after today, and workout 4 is skipped.
    expect(nextScheduledDay(workouts, true, '2027-01-06', 3)).toBe('2027-01-08');
    expect(nextScheduledDay(workouts, false, '2027-01-06', 3)).toBeUndefined();
  });

  it('never takes the workout being done, started ahead of its day and still upcoming', () => {
    const workouts = [
      { workoutNum: 3, week: 1, date: '2027-01-07', status: 'upcoming' as const },
      { workoutNum: 4, week: 1, date: '2027-01-09', status: 'upcoming' as const },
    ];
    expect(nextScheduledDay(workouts, true, '2027-01-06', 3)).toBe('2027-01-09');
  });
});

describe('scheduling and cancelling them (#3440)', () => {
  const now = new Date(2027, 0, 5, 18, 30);

  it('schedules both with fixed identifiers, date triggers and the web notification’s words', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3, nextScheduledDate: '2027-01-08' }, ON, now);
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(REMINDER_CHANNEL, expect.anything());
    expect(scheduled()).toEqual([
      { identifier: REMINDER_IDS.morning, content: WORDS, trigger: { type: 'date', date: new Date(2027, 0, 6, 8, 0), channelId: REMINDER_CHANNEL } },
      { identifier: REMINDER_IDS.evening, content: WORDS, trigger: { type: 'date', date: new Date(2027, 0, 7, 19, 0), channelId: REMINDER_CHANNEL } },
    ]);
    expect(cancelled()).toEqual([]);
  });

  it('cancels the evening one when no workout is scheduled, keeping the morning one', async () => {
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3 }, ON, now);
    expect(scheduled().map((r) => r.identifier)).toEqual([REMINDER_IDS.morning]);
    expect(cancelled()).toEqual([REMINDER_IDS.evening]);
  });

  it('says Finish workout is left when every set is logged, and makes no claim past a complex', async () => {
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 0 }, ON, now);
    expect(scheduled()[0]?.content.body).toBe('Every set is logged. Tap to go back and finish it.');
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 0, hasComplex: true }, ON, now);
    expect(scheduled()[1]?.content.body).toBe('Tap to go back and finish it.');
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

  it('warns of a time that is not HH:MM only where that reminder would go off', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const badEvening = { ...ON, evening: '7pm' };
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3 }, badEvening, now);
    expect(warn).not.toHaveBeenCalled();
    await scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3, nextScheduledDate: '2027-01-08' }, badEvening, now);
    expect(warn).toHaveBeenCalledWith('[reminders] time not HH:MM, skipped', 'evening', '7pm');
  });

  it('keeps the other reminder when one fails, and never throws', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.mocked(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error('no'));
    await expect(scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3, nextScheduledDate: '2027-01-08' }, ON, now)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[reminders] schedule failed', REMINDER_IDS.morning, expect.any(Error));
    expect(scheduled().map((r) => r.identifier)).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
  });

  it('runs a cancel after a schedule started before it, never under it', async () => {
    let release: () => void = () => undefined;
    jest.mocked(Notifications.scheduleNotificationAsync).mockImplementationOnce(
      () => new Promise<string>((resolve) => (release = () => resolve(REMINDER_IDS.morning))),
    );
    const scheduling = scheduleWorkoutReminders({ workoutNum: 4, setsLeft: 3 }, ON, now);
    const cancelling = cancelWorkoutReminders();
    await waitFor(() => expect(Notifications.scheduleNotificationAsync).toHaveBeenCalled());
    expect(cancelled()).toEqual([]);
    release();
    await Promise.all([scheduling, cancelling]);
    // The evening one the schedule cancelled, then both by the cancel that came after.
    expect(cancelled()).toEqual([REMINDER_IDS.evening, REMINDER_IDS.morning, REMINDER_IDS.evening]);
  });

  it('reads a permission status it doesn’t know as not answered yet', async () => {
    mock.getPermissionsAsync.mockResolvedValueOnce({ status: 'provisional' });
    await expect(reminderPermission()).resolves.toBe('undetermined');
  });
});

describe('a tapped reminder (#3440)', () => {
  function Taps({ ready }: { ready: boolean }) {
    useReminderTaps(ready);
    return null;
  }

  it('opens the Workout tab once signed in, and forgets the tap', () => {
    const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
    mock.setLastResponse(REMINDER_IDS.evening);
    const { rerender } = render(<Taps ready={false} />);
    expect(navigate).not.toHaveBeenCalled();
    rerender(<Taps ready />);
    expect(navigate).toHaveBeenCalledWith('/workout');
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled();
  });

  it('leaves another notification’s tap alone', () => {
    const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
    mock.setLastResponse('timer');
    render(<Taps ready />);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shows a reminder due with the app in front, and nothing else', async () => {
    render(<Taps ready />);
    const handler = mock.setNotificationHandler.mock.calls[0]?.[0];
    if (!handler) throw new Error('no notification handler set');
    const handling = (identifier: string) => handler.handleNotification({ request: { identifier } } as Notifications.Notification);
    await expect(handling(REMINDER_IDS.morning)).resolves.toMatchObject({ shouldShowBanner: true, shouldShowList: true });
    await expect(handling('timer')).resolves.toMatchObject({ shouldShowBanner: false, shouldShowList: false });
  });
});

describe('the Workout tab sets them when the app leaves the front (#3440)', () => {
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
    setCurrentState('active');
  });
  const setCurrentState = (state: string) => {
    (AppState as unknown as { currentState: string }).currentState = state;
  };

  async function show() {
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
  }
  const squatSet = (n: number) => within(screen.getByTestId(`set-row-Squat-Set ${n}`));
  async function logFirstSet() {
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '5');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText(/Logged/);
  }

  it('schedules a reminder for a started workout, with its sets left', async () => {
    await show();
    await logFirstSet();
    act(() => tell('background'));
    await waitFor(() => expect(scheduled()).toHaveLength(1));
    expect(scheduled()[0]?.identifier).toBe(REMINDER_IDS.morning);
    expect(scheduled()[0]?.content.title).toBe("Workout 1 isn't finished.");
    expect(scheduled()[0]?.content.body).toMatch(/sets? (is|are) left to log/);
  });

  it('asks Android’s permission when the workout starts, if it was never answered', async () => {
    mock.setPermission('undetermined');
    await show();
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    await logFirstSet();
    await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1));
  });

  it('schedules none for a workout not started, and cancels any left', async () => {
    await show();
    act(() => tell('background'));
    await waitFor(() => expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]));
    expect(scheduled()).toEqual([]);
  });

  it('leaves them as they are from a visit whose workout wasn’t read again', async () => {
    await show();
    await logFirstSet();
    // Back in front on another tab: this tab doesn't read, so what it shows may be out of date.
    act(() => tell('active'));
    act(() => tell('background'));
    // What the app leaving queued runs before this cancel, so it's done once this is.
    await act(() => cancelWorkoutReminders());
    expect(scheduled()).toEqual([]);
    expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
  });

  it('sets them for a set whose save lands after the app left', async () => {
    await show();
    // The set's save is held until the app is in the background.
    const stubbed = global.fetch;
    let land: () => void = () => undefined;
    global.fetch = (input, init) =>
      String(input).endsWith('/lift-records') && init?.method === 'POST'
        ? new Promise<Response>((resolve) => (land = () => resolve(stubbed(input, init))))
        : stubbed(input, init);
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '5');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    setCurrentState('background');
    act(() => tell('background'));
    // Not started yet when the app left: both cancelled.
    await waitFor(() => expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]));
    land();
    await waitFor(() => expect(scheduled()).toHaveLength(1));
    expect(scheduled()[0]?.identifier).toBe(REMINDER_IDS.morning);
  });

  it('leaves them as they are for a set saved after coming back, with the workout not read again', async () => {
    await show();
    // Back in front on another tab: this tab doesn't read, so a set saved now isn't a fresh read.
    act(() => tell('active'));
    await logFirstSet();
    act(() => tell('background'));
    await act(() => cancelWorkoutReminders());
    expect(scheduled()).toEqual([]);
  });

  it('leaves them as they are when the read on coming back fails', async () => {
    await show();
    await logFirstSet();
    act(() => tell('background'));
    await waitFor(() => expect(scheduled()).toHaveLength(1));
    mock.resetNotifications();
    // Back in front on this tab, with no connection: the workout shown is the earlier visit's.
    global.fetch = () => Promise.reject(new Error('offline'));
    act(() => tell('active'));
    await screen.findByText(/Couldn’t check this workout for changes/);
    act(() => tell('background'));
    await act(() => cancelWorkoutReminders());
    expect(scheduled()).toEqual([]);
    expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]);
  });

  it('lets a finish that comes while the settings are read go last', async () => {
    api.squatSets = [1, 2, 3].map((n) => ({ id: `s${n}`, setNum: n, weight: 300, reps: 5, amrap: false, notes: '' }));
    await show();
    // The started workout's settings read, for the permission, is done.
    await waitFor(() => expect(Notifications.getPermissionsAsync).toHaveBeenCalled());
    // The read after finishing never answers, so the finished workout stays on screen.
    const stubbed = global.fetch;
    let readAfterEnd = false;
    global.fetch = (input, init) => {
      if (api.ends.length === 0 || !String(input).endsWith('/users/me/settings')) return stubbed(input, init);
      readAfterEnd = true;
      return new Promise<Response>(() => undefined);
    };
    // The settings read when the app leaves is held until the finish is under way.
    const settings = await timerStorage.loadSettings();
    let release: () => void = () => undefined;
    jest.spyOn(timerStorage, 'loadSettings').mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(settings))));
    act(() => tell('background'));
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(readAfterEnd).toBe(true));
    release();
    // The turn the app leaving queued finds the workout finished, so it cancels as the finish does.
    await waitFor(() => expect(cancelled()).toHaveLength(4));
    await act(() => cancelWorkoutReminders());
    expect(scheduled()).toEqual([]);
    expect(cancelled()).toHaveLength(6);
  });

  it('cancels them once the workout is finished, even before the next workout reads', async () => {
    api.squatSets = [1, 2, 3].map((n) => ({ id: `s${n}`, setNum: n, weight: 300, reps: 5, amrap: false, notes: '' }));
    await show();
    // The read after finishing never answers, so the finished workout stays on screen.
    const stubbed = global.fetch;
    global.fetch = (input, init) =>
      api.ends.length > 0 && String(input).endsWith('/users/me/settings') ? new Promise<Response>(() => undefined) : stubbed(input, init);
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]));
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    act(() => tell('background'));
    await waitFor(() => expect(cancelled()).toHaveLength(4));
    expect(scheduled()).toEqual([]);
  });
});
