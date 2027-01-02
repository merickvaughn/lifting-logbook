import { localToday } from '@lifting-logbook/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, AppState, Linking, ScrollView, Text, TextInput } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { NoMaxCard } from './components/NoMaxCard';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
import { pressWhenReady } from './pressWhenReady';
import { ThemeProvider } from './theme';
import { install, MACROCYCLE_CHANGES, modification, PROGRAM, row, SPECS, type WorkoutApi } from './workoutApi.stub';

/** Day 1 with a Dip, a bodyweight lift, after the stub's own lifts. */
const DIP_DAY = [...SPECS, row('Dip', 0, { order: 3 })];

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

// Rendered on its own, outside a router, the screen is told its tab is shown; a test through the
// router (`renderRouter`) sets this back so the router's own path is used.
let mockPath: string | undefined;
jest.mock('expo-router', () => {
  const actual = jest.requireActual('expo-router');
  return { ...actual, usePathname: () => mockPath ?? actual.usePathname() };
});
// The timer has its own tests (timer.test.tsx); here only what the screen hands it is checked.
let mockTimerSets: unknown;
type MockSetRef = { lift: string; setNum: number };
type MockTimerProps = {
  loggedSets?: unknown;
  onLogSet?: (set: MockSetRef) => void;
  logStateOf?: (set: MockSetRef) => unknown;
  stagedOf?: (set: MockSetRef) => boolean;
};
let mockTimerProps: MockTimerProps = {};
jest.mock('./components/timer/WorkoutTimerEntry', () => ({
  WorkoutTimerEntry: (props: MockTimerProps) => {
    mockTimerSets = props.loggedSets;
    mockTimerProps = props;
    return null;
  },
}));
// jest-expo's mock of the native module makes no keys; Node's own random UUID stands in.
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const WEB = ENVIRONMENTS.staging.webUrl;
const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  mockPath = '/workout';
  resetClerk();
  api = install();
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(AppState, 'addEventListener');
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

/** Leaves the app and comes back, which reads the workout again; waits for that read. */
async function backAndForth() {
  const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/users/me/settings')).length;
  const before = reads();
  const tell = (state: string) =>
    jest.mocked(AppState.addEventListener).mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));
  act(() => tell('background'));
  act(() => tell('active'));
  await waitFor(() => expect(reads()).toBe(before + 1));
}

const TAB_ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': AuthedLayout,
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/workout': WorkoutScreen,
};

describe('the workout screen (#3054)', () => {
  it('opens from its tab under its own header (#3128)', async () => {
    mockPath = undefined;
    const router = renderRouter(TAB_ROUTES, { initialUrl: '/' });
    fireEvent.press(await screen.findByRole('button', { name: 'Workout' }));
    expect(await screen.findByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    expect(router.getPathname()).toBe('/workout');
    // The tab's own header.
    expect(screen.getByRole('heading', { name: 'Workout' })).toBeTruthy();
  });

  it('reads again on coming back to its tab, so a weigh-in recorded meanwhile lets a bodyweight lift log (#3128)', async () => {
    mockPath = undefined;
    api.specs = DIP_DAY;
    api.extraLifts = [{ lift: 'Dip', sets: [], planned: true }];
    renderRouter(TAB_ROUTES, { initialUrl: '/workout' });
    expect(await screen.findByText('Its weights need your weigh-in for the workout’s day. Log it on the web, which asks for it.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Today' }));
    api.weighIn = 180;
    fireEvent.press(screen.getByRole('button', { name: 'Workout' }));
    expect(await screen.findByText('Body weight for the day: 180 lbs')).toBeTruthy();
  });

  it('lists the current workout’s lifts with their warm-ups and planned sets', async () => {
    await show();
    expect(screen.getByText(`Day 1 · Today · ${localToday()}`)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Squat' })).toBeTruthy();
    expect(screen.getByText('5 × 120 lbs')).toBeTruthy();
    expect(screen.getByText('4 × 150 lbs')).toBeTruthy();
    expect(squatSet(1).getByText('Planned: 5 × 300 lbs')).toBeTruthy();
    // The top set is AMRAP, as on the web (#1086).
    expect(squatSet(3).getByText('Planned: 5+ × 300 lbs')).toBeTruthy();
    expect(squatSet(3).getByText(/AMRAP/)).toBeTruthy();
    // The form opens at the plan.
    expect(squatSet(1).getByLabelText('Squat set 1 weight (lbs)').props.value).toBe('300');
    expect(squatSet(1).getByLabelText('Squat set 1 reps').props.value).toBe('5');
  });

  it('sends a lift the phone can’t log yet to the workout on the web', async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Pull-up' })).toBeTruthy();
    expect(screen.getByText('In a group with a time cap, whose clock the web runs. Log it on the web for now.')).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Log Pull-up on the web' }));
    expect(Linking.openURL).toHaveBeenCalledWith(`${WEB}/macrocycle/1/workout/1`);
  });

  it('logs a set and shows it logged', async () => {
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '6');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 6 × 300 lbs')).toBeTruthy();
    expect(api.logs).toHaveLength(1);
    expect(api.logs[0]?.body).toEqual({
      program: PROGRAM,
      macrocycleNum: 1,
      workoutNum: 1,
      date: localToday(),
      lift: 'Squat',
      setNum: 1,
      weight: 300,
      reps: 6,
      plannedWeight: 300,
    });
    expect(api.logs[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    // The other sets are still to log.
    expect(squatSet(2).getByRole('button', { name: 'Log Squat set 2' })).toBeTruthy();
  });

  it('logs a set only from its Log button, not the keyboard’s done key', async () => {
    await show();
    fireEvent(squatSet(1).getByLabelText('Squat set 1 reps'), 'submitEditing');
    fireEvent(squatSet(1).getByLabelText('Squat set 1 weight (lbs)'), 'submitEditing');
    expect(api.logs).toHaveLength(0);
    expect(squatSet(1).getByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
  });

  it('keeps a failed set with its error, and Retry sends it again under the same key', async () => {
    api.logAnswer = 'offline';
    await show();
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Log Squat set 2' }));
    expect(await squatSet(2).findByText('Couldn’t log this set. Check your connection and try again.')).toBeTruthy();
    // The typed values stay.
    expect(squatSet(2).getByLabelText('Squat set 2 weight (lbs)').props.value).toBe('300');
    api.logAnswer = 'ok';
    await pressWhenReady(() => squatSet(2).getByRole('button', { name: 'Retry Squat set 2' }));
    expect(await squatSet(2).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(api.logs).toHaveLength(2);
    expect(api.logs[1]?.key).toBe(api.logs[0]?.key);
  });

  it('sends a failed set’s key again after the Workout tab is closed and opened (#3183)', async () => {
    api.logAnswer = 'offline';
    await show();
    fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
    expect(await squatSet(3).findByText('Couldn’t log this set. Check your connection and try again.')).toBeTruthy();
    screen.unmount();
    api.logAnswer = 'ok';
    await show();
    fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
    expect(await squatSet(3).findByText(/✓ Logged/)).toBeTruthy();
    expect(api.logs).toHaveLength(2);
    expect(api.logs[1]?.key).toBe(api.logs[0]?.key);
  });

  it('shows the API’s words for a set it refuses, and a changed set gets a new key', async () => {
    api.logAnswer = 'refused';
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '500');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('Reps must be at most 100.')).toBeTruthy();
    api.logAnswer = 'ok';
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '5');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(api.logs[1]?.key).not.toBe(api.logs[0]?.key);
  });

  it('says what to type when a set can’t be logged as typed, and sends nothing', async () => {
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('Enter a weight of 0 or more and reps above 0.')).toBeTruthy();
    expect(api.logs).toHaveLength(0);
  });

  it('shows a set the workout already has as logged', async () => {
    api.squatSets = [{ id: 'r1', setNum: 1, weight: 295, reps: 7, amrap: false, notes: '' }];
    await show();
    expect(squatSet(1).getByText('✓ Logged 7 × 295 lbs')).toBeTruthy();
    expect(squatSet(1).queryByRole('button', { name: 'Log Squat set 1' })).toBeNull();
  });

  it('hands the timer the sets logged before, so its Start begins after them (#3110)', async () => {
    api.squatSets = [{ id: 'r1', setNum: 1, weight: 295, reps: 7, amrap: false, notes: '' }];
    await show();
    expect(mockTimerSets).toEqual([{ lift: 'Squat', setNum: 1 }]);
  });

  it('logs a set from the timer as its own Log does, with the values its fields show (#3110)', async () => {
    await show();
    fireEvent.changeText(squatSet(2).getByLabelText('Squat set 2 reps'), '6');
    act(() => mockTimerProps.onLogSet?.({ lift: 'Squat', setNum: 2 }));
    expect(await squatSet(2).findByText('✓ Logged 6 × 300 lbs')).toBeTruthy();
    expect(api.logs).toHaveLength(1);
    expect(api.logs[0]?.body).toEqual({
      program: PROGRAM,
      macrocycleNum: 1,
      workoutNum: 1,
      date: localToday(),
      lift: 'Squat',
      setNum: 2,
      weight: 300,
      reps: 6,
      plannedWeight: 300,
    });
    expect(api.logs[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(mockTimerSets).toEqual([{ lift: 'Squat', setNum: 2 }]);
    expect(mockTimerProps.logStateOf?.({ lift: 'Squat', setNum: 2 })).toEqual({ status: 'idle' });
  });

  it('logs a set from the timer with the lift’s modifications, as its own Log does (#3110, #3107)', async () => {
    api.specs = [row('Squat', 0, { amrap: true, modifications: ['m1'] }), ...SPECS.slice(1)];
    api.modifications = { Squat: [modification('m1', 'Paused', 'Squat')] };
    await show();
    await squatSet(1).findByRole('button', { name: 'Log Squat set 1' });
    act(() => mockTimerProps.onLogSet?.({ lift: 'Squat', setNum: 1 }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs · Paused')).toBeTruthy();
    expect(api.logs.at(-1)?.body).toMatchObject({ lift: 'Squat', setNum: 1, modifications: ['m1'] });
  });

  it('tells the timer which sets log with drop or rest-pause stages, so their Log stays on the row (#3110)', async () => {
    const DROP = { style: 'drop' as const, stages: 1, reps: null, dropPct: 20, rule: 'first' as const };
    api.specs = [row('Squat', 0, { amrap: true, lastSet: DROP }), ...SPECS.slice(1)];
    await show();
    await squatSet(3).findByLabelText('Squat set 3 drop 1 weight in lbs');
    expect(mockTimerProps.stagedOf?.({ lift: 'Squat', setNum: 3 })).toBe(true);
    expect(mockTimerProps.stagedOf?.({ lift: 'Squat', setNum: 1 })).toBe(false);
  });

  it('keeps the workout on screen when it reads again, with its logged and typed sets', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    fireEvent.changeText(squatSet(2).getByLabelText('Squat set 2 reps'), '4');
    // The dashboard now counts workout 1 done, but it isn't ended: it is under way.
    api.completed = [1];
    api.squatSets = [{ id: 'rec-1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '' }];
    await backAndForth();
    expect(await screen.findByText(`Day 1 · Under way · ${localToday()}`)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(squatSet(2).getByLabelText('Squat set 2 reps').props.value).toBe('4');
  });

  it('opens a workout under way, whatever day it was logged on (#2850)', async () => {
    // Workout 2 was logged early and not ended; workout 1 is still to do.
    api.completed = [2];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(screen.getByText(/Under way/)).toBeTruthy();
  });

  it('opens the next workout once the last one is ended', async () => {
    api.completed = [1];
    api.ended = [1];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Deadlift' })).toBeTruthy();
  });

  it('shows a set as the API now has it when it reads again: one removed on the web can be logged again', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    // Removed on the web: the workout has no sets again.
    await backAndForth();
    expect(await squatSet(1).findByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
    expect(squatSet(1).queryByText(/Logged/)).toBeNull();
  });

  it('keeps the workout when a read again fails, with a note and a Retry', async () => {
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '6');
    api.readFails = true;
    await backAndForth();
    expect(await screen.findByText('Couldn’t check this workout for changes. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    expect(squatSet(1).getByLabelText('Squat set 1 reps').props.value).toBe('6');
    api.readFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    // A boolean, not `expect(element).toBeNull()`: each failed check of that prints the element's
    // whole React fiber, which holds up the read it waits for (#3262).
    await waitFor(() => expect(screen.queryByText(/Couldn’t check this workout/) === null).toBe(true));
  });

  it('reads again when the API already has the set, and shows it logged', async () => {
    await show();
    api.logAnswer = 'conflict';
    api.squatSets = [{ id: 'rec-0', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '' }];
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(screen.queryByText('This set is already logged.')).toBeNull();
  });

  it('keeps a set’s key while its first request is still running, and Retry resends under it', async () => {
    await show();
    api.logAnswer = 'in-use';
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('This set is still being logged. Try again in a moment.')).toBeTruthy();
    api.logAnswer = 'ok';
    await pressWhenReady(() => squatSet(1).getByRole('button', { name: 'Retry Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(api.logs[1]?.key).toBe(api.logs[0]?.key);
  });

  it('shows the API’s words for a 409 that stored nothing, and doesn’t read again', async () => {
    await show();
    const reads = jest.mocked(global.fetch).mock.calls.length;
    api.logAnswer = 'busy';
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('This macrocycle is busy. Try again in a moment.')).toBeTruthy();
    // Only the Log itself went out.
    expect(jest.mocked(global.fetch).mock.calls.length).toBe(reads + 1);
  });

  it('keeps a set logged while a read already on its way comes back without it', async () => {
    await show();
    let land = () => {};
    api.logGate = new Promise((resolve) => (land = resolve));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    // A read goes out first and answers without the set; the Log lands after it was sent.
    const tell = (state: string) =>
      jest.mocked(AppState.addEventListener).mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));
    act(() => tell('background'));
    act(() => tell('active'));
    await act(async () => land());
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    await waitFor(() => expect(jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).includes('/workouts/')).length).toBe(2));
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
  });

  it('drops the answer to a Log for a workout no longer on screen', async () => {
    await show();
    let land = () => {};
    api.logGate = new Promise((resolve) => (land = resolve));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    // Workout 1 is ended on the web meanwhile, so the read moves to workout 2, which has a Squat
    // set 1 of its own: the set the Log's answer would otherwise land on.
    api.specs = [...SPECS, row('Squat', 2, { order: 2 })];
    api.nextLifts = [{ lift: 'Deadlift', sets: [], planned: true }, { lift: 'Squat', sets: [], planned: true }];
    api.completed = [1];
    api.ended = [1];
    await backAndForth();
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    await act(async () => land());
    expect(screen.queryByText(/Logged/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Log Deadlift set 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
  });

  it('counts the lifts left for the web when every set the app can log is logged, and offers End workout', async () => {
    api.squatSets = [1, 2, 3].map((setNum) => ({ id: `s${setNum}`, setNum, weight: 300, reps: 5, amrap: false, notes: '' }));
    await show();
    expect(screen.getByText('3 of 3 sets logged, 1 lift for the web.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull();
    expect(screen.getByRole('button', { name: 'End workout' })).toBeTruthy();
  });

  it('says so when no workout is left, and links the macrocycle on the web', async () => {
    api.completed = [1, 2];
    api.ended = [1, 2];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'No workout to log' })).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Open your macrocycle on the web' }));
    expect(Linking.openURL).toHaveBeenCalledWith(`${WEB}/macrocycle/1`);
  });

  // spec: requirement-309
  it('offers a non-cycle workout, with a workout to log or none (#3240)', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Log a non-cycle workout' }));
    expect(push).toHaveBeenLastCalledWith('/non-cycle/new');
    screen.unmount();
    api.completed = [1, 2];
    api.ended = [1, 2];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'No workout to log' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Log a non-cycle workout' }));
    expect(push).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['with no macrocycle under way', () => undefined],
    // A deleted custom program: its spec can't be read, which isn't a connection problem.
    ['whose program’s spec can’t be read either', () => (api.specFails = true)],
  ])('sends a lifter %s to the web to start a macrocycle', async (_, stage) => {
    api.noMacrocycle = true;
    stage();
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'No workout to log' })).toBeTruthy();
    expect(screen.getByText('There’s no macrocycle under way. Start one on the web, then come back to log it here.')).toBeTruthy();
    expect(screen.queryByText('Every workout in this macrocycle is logged or skipped.')).toBeNull();
    fireEvent.press(screen.getByRole('link', { name: 'Start a macrocycle on the web' }));
    expect(Linking.openURL).toHaveBeenCalledWith(`${WEB}/`);
  });

  it.each(MACROCYCLE_CHANGES)('reads the workout again when a Log is refused with %s, and logs under the new macrocycle', async (code) => {
    await show();
    api.logAnswer = code;
    api.macrocycleId = 'mc-2';
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await screen.findByText('This workout changed since you opened it, so it’s shown again. Check your set and log it again.')).toBeTruthy();
    // No "reload the page" on a phone, and no Retry that resends the stale ids.
    expect(screen.queryByText('Reload the page.')).toBeNull();
    expect(squatSet(1).queryByRole('button', { name: 'Retry Squat set 1' })).toBeNull();
    api.logAnswer = 'ok';
    fireEvent.press(await squatSet(1).findByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(api.logs.map((l) => l.macrocycleId)).toEqual(['mc-1', 'mc-2']);
    expect(api.logs[1]?.key).not.toBe(api.logs[0]?.key);
    expect(screen.queryByText('This workout changed since you opened it, so it’s shown again. Check your set and log it again.')).toBeNull();
  });

  describe('a lift the phone sends to the web, in the card’s words', () => {
    it.each([
      [
        'a lift not in the day’s program, such as focus work',
        () => (api.extraLifts = [{ lift: 'Barbell Curl', planned: false, sets: [{ id: 'r8', setNum: 1, weight: 60, reps: 10, amrap: false, notes: '' }] }]),
        'An extra lift outside your program. Log it on the web for now.',
      ],
      [
        'a bodyweight lift with no weigh-in for the day',
        () => {
          api.specs = DIP_DAY;
          api.extraLifts = [{ lift: 'Dip', sets: [], planned: true }];
        },
        'Its weights need your weigh-in for the workout’s day. Log it on the web, which asks for it.',
      ],
      [
        'a bodyweight lift whose weigh-in read failed',
        () => {
          api.specs = DIP_DAY;
          api.extraLifts = [{ lift: 'Dip', sets: [], planned: true }];
          api.weighIn = 'fails';
        },
        'Its weights need your weigh-in for the workout’s day. Log it on the web, which asks for it.',
      ],
    ])('%s', async (_, stage, words) => {
      stage();
      await show();
      expect(screen.getByText(words)).toBeTruthy();
    });
  });

  describe('what a Log sends besides the set', () => {
    const squatDone = [1, 2, 3].map((setNum) => ({ id: `s${setNum}`, setNum, weight: 300, reps: 5, amrap: false, notes: '' }));

    it('an added lift’s set holds the max, with no planned weight (#1579)', async () => {
      api.squatSets = squatDone;
      api.extraLifts = [{ lift: 'Deadlift', sets: [], planned: true, added: true }];
      await show();
      fireEvent.press(screen.getByRole('button', { name: 'Log Deadlift set 1' }));
      await waitFor(() => expect(api.logs).toHaveLength(1));
      expect(api.logs[0]?.body).toMatchObject({ lift: 'Deadlift', holdsMax: true });
      expect(api.logs[0]?.body).not.toHaveProperty('plannedWeight');
    });

    it('a bodyweight lift’s set carries the day’s body weight (#1613)', async () => {
      api.squatSets = squatDone;
      api.specs = DIP_DAY;
      api.extraLifts = [{ lift: 'Dip', sets: [], planned: true }];
      api.weighIn = 180;
      await show();
      expect(screen.getByText('Body weight for the day: 180 lbs')).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Log Dip set 1' }));
      await waitFor(() => expect(api.logs).toHaveLength(1));
      expect(api.logs[0]?.body).toMatchObject({ lift: 'Dip', loggedBodyWeight: 180 });
    });

    it('a swapped lift’s set names the slot it stands in (#2533)', async () => {
      api.squatSets = squatDone;
      api.specs = [...SPECS, row('Bench Press', 0, { order: 3 })];
      api.extraLifts = [{ lift: 'Deadlift', sets: [], planned: true, replaces: 'Bench Press' }];
      await show();
      fireEvent.press(screen.getByRole('button', { name: 'Log Deadlift set 1' }));
      await waitFor(() => expect(api.logs).toHaveLength(1));
      expect(api.logs[0]?.body).toMatchObject({ lift: 'Deadlift', replaces: 'Bench Press', plannedWeight: 300 });
    });

    it('plans by the row and the catalog when the lift settings can’t be read', async () => {
      api.squatSets = squatDone;
      api.extraLifts = [{ lift: 'Deadlift', sets: [], planned: true, added: true }];
      api.metadataFails = true;
      await show();
      expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).endsWith('/lifts/metadata'))).toBe(true);
      expect(screen.getByRole('header', { name: 'Deadlift' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Log Deadlift set 1' })).toBeTruthy();
    });
  });

  // spec: requirement-346
  describe('Add a set, past the plan (#3330)', () => {
    const squatDone = [1, 2, 3].map((setNum) => ({ id: `s${setNum}`, setNum, weight: 300, reps: 5, amrap: false, notes: '' }));
    const calf = () => within(screen.getByTestId('lift-card-Calf Raise'));

    it('logs a set for an added lift with no sets planned, as the web logger sends it', async () => {
      api.squatSets = squatDone;
      api.extraLifts = [{ lift: 'Calf Raise', sets: [], planned: true, added: true }];
      await show();
      expect(calf().getByText('No sets planned.')).toBeTruthy();
      expect(calf().queryByRole('button', { name: /^Log Calf Raise/ })).toBeNull();
      fireEvent.press(calf().getByRole('button', { name: 'Add a set to Calf Raise' }));
      const set1 = within(await screen.findByTestId('set-row-Calf Raise-Set 1'));
      expect(set1.getByText('Added past the plan')).toBeTruthy();
      // The card no longer says no sets once one is there, and Remove sits under Log, not above it.
      expect(calf().queryByText('No sets planned.')).toBeNull();
      const order = set1.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
      expect(order.indexOf('Remove Calf Raise set 1, added past the plan')).toBeGreaterThan(order.indexOf('Log Calf Raise set 1'));
      // Nothing before it to prefill from, so its fields open empty.
      expect(set1.getByLabelText('Calf Raise set 1 weight (lbs)').props.value).toBe('');
      expect(set1.getByLabelText('Calf Raise set 1 reps').props.value).toBe('');
      fireEvent.changeText(set1.getByLabelText('Calf Raise set 1 weight (lbs)'), '90');
      fireEvent.changeText(set1.getByLabelText('Calf Raise set 1 reps'), '12');
      fireEvent.press(set1.getByRole('button', { name: 'Log Calf Raise set 1' }));
      await waitFor(() => expect(api.logs).toHaveLength(1));
      expect(api.logs[0]?.body).toMatchObject({ lift: 'Calf Raise', setNum: 1, weight: 90, reps: 12, holdsMax: true });
      expect(api.logs[0]?.body).not.toHaveProperty('plannedWeight');
      expect(await set1.findByText('✓ Logged 12 × 90 lbs')).toBeTruthy();
    });

    it('adds a set after a planned lift’s last, prefilled from what was logged, and holds its max', async () => {
      api.pullUp = false;
      api.squatSets = squatDone;
      await show();
      expect(screen.getByText('3 of 3 sets logged.')).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Add a set to Squat' }));
      expect(await screen.findByText('3 of 4 sets logged.')).toBeTruthy();
      expect(squatSet(4).getByLabelText('Squat set 4 weight (lbs)').props.value).toBe('300');
      expect(squatSet(4).getByLabelText('Squat set 4 reps').props.value).toBe('5');
      fireEvent.press(squatSet(4).getByRole('button', { name: 'Log Squat set 4' }));
      await waitFor(() => expect(api.logs).toHaveLength(1));
      expect(api.logs[0]?.body).toMatchObject({ lift: 'Squat', setNum: 4, weight: 300, reps: 5, holdsMax: true });
      expect(api.logs[0]?.body).not.toHaveProperty('plannedWeight');
    });

    it('takes an added set not logged off again', async () => {
      api.pullUp = false;
      api.squatSets = squatDone;
      await show();
      fireEvent.press(screen.getByRole('button', { name: 'Add a set to Squat' }));
      fireEvent.press(await squatSet(4).findByRole('button', { name: 'Remove Squat set 4, added past the plan' }));
      expect(await screen.findByText('3 of 3 sets logged.')).toBeTruthy();
      expect(screen.queryByTestId('set-row-Squat-Set 4')).toBeNull();
      expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy();
    });
  });

  it('says a read failed and reads again on Retry', async () => {
    api.readFails = true;
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Couldn’t load your workout. Check your connection and try again.')).toBeTruthy();
    api.readFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy());
  });
});

describe('on to the next lift after a lift’s last set (#3413)', () => {
  // spec: requirement-332
  let announce: jest.SpyInstance;
  let scrollTo: jest.Mock;
  let scrollToEnd: jest.Mock;
  beforeEach(() => {
    // Squat, then Dip, which logs with the day's weigh-in; no Pull-up, which the web logs.
    api.specs = DIP_DAY;
    api.extraLifts = [{ lift: 'Dip', sets: [], planned: true }];
    api.weighIn = 180;
    api.pullUp = false;
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    // React Native's Jest ScrollView keeps its scroll methods on the prototype, as jest.fn.
    const proto = ScrollView.prototype as unknown as { scrollTo: jest.Mock; scrollToEnd: jest.Mock };
    scrollTo = proto.scrollTo;
    scrollToEnd = proto.scrollToEnd;
    scrollTo.mockClear();
    scrollToEnd.mockClear();
  });

  const setOf = (lift: string, n: number) => within(screen.getByTestId(`set-row-${lift}-Set ${n}`));
  const setCount = (lift: string) => screen.queryAllByTestId(new RegExp(`^set-row-${lift}-Set \\d+$`)).length;
  async function log(lift: string, n: number) {
    fireEvent.press(setOf(lift, n).getByRole('button', { name: `Log ${lift} set ${n}` }));
    expect(await setOf(lift, n).findByText(/^✓ Logged/)).toBeTruthy();
  }
  const moves = () => announce.mock.calls.map(([text]) => String(text));

  it('moves on to the next lift with a set to log, and after the last says every lift is logged', async () => {
    await show();
    // Where Dip's card sits, as its layout reports it.
    fireEvent(screen.getByTestId('lift-card-Dip'), 'layout', { nativeEvent: { layout: { x: 0, y: 500, width: 300, height: 200 } } });
    const squats = setCount('Squat');
    for (let n = 1; n < squats; n += 1) await log('Squat', n);
    // Not after a set that isn't the lift's last.
    expect(moves()).toEqual([]);
    expect(scrollTo).not.toHaveBeenCalled();
    await log('Squat', squats);
    expect(moves()).toEqual([`Logged Squat, set ${squats}. Next: Dip.`]);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 484, animated: true });

    const dips = setCount('Dip');
    for (let n = 1; n <= dips; n += 1) await log('Dip', n);
    expect(moves().at(-1)).toBe(`Logged Dip, set ${dips}. Every lift is logged, ready to finish.`);
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it('looks past the last lift to the first', async () => {
    await show();
    const dips = setCount('Dip');
    for (let n = 1; n <= dips; n += 1) await log('Dip', n);
    expect(moves()).toEqual([`Logged Dip, set ${dips}. Next: Squat.`]);
  });

  it('stays put when the lifter went on to another field while the set was on its way', async () => {
    await show();
    const squats = setCount('Squat');
    for (let n = 1; n < squats; n += 1) await log('Squat', n);
    // No field focused as Log is tapped (Jest's own answer), another one by the time it lands.
    expect(TextInput.State.currentlyFocusedInput()).toBeNull();
    fireEvent.press(setOf('Squat', squats).getByRole('button', { name: `Log Squat set ${squats}` }));
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({} as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
    expect(await setOf('Squat', squats).findByText(/^✓ Logged/)).toBeTruthy();
    expect(moves()).toEqual([]);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('Manage Lifts from the workout (#3190)', () => {
  /** Stands in for Manage Lifts: says what it was opened with, and goes back. */
  function ManageLiftsStandIn() {
    const params = useLocalSearchParams();
    return (
      <>
        <Text>{`Manage Lifts for ${JSON.stringify(params)}`}</Text>
        <Text accessibilityRole="button" onPress={() => router.back()}>
          Done
        </Text>
      </>
    );
  }
  const ROUTES = { ...TAB_ROUTES, '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index': ManageLiftsStandIn };

  it('opens Manage Lifts for the workout shown, with its macrocycle, and shows the changed lifts on coming back', async () => {
    mockPath = undefined;
    const at = renderRouter(ROUTES, { initialUrl: '/workout' });
    expect(await screen.findByRole('header', { name: 'Pull-up' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Manage Lifts' }));
    await screen.findByText(/^Manage Lifts for /);
    expect(at.getPathname()).toBe('/macrocycle/1/workout/1/manage-lifts');
    expect(at.getSearchParams()).toEqual({ macrocycleNum: '1', workoutNum: '1', macrocycleId: 'mc-1' });
    // Manage Lifts removed the Pull-up from this workout.
    api.pullUp = false;
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Pull-up' }) === null).toBe(true));
    expect(at.getPathname()).toBe('/workout');
    expect(screen.getByRole('header', { name: 'Squat' })).toBeTruthy();
  });

  it('says that adding a lift here is Manage Lifts, and only an off-plan lift is on the web', async () => {
    await show();
    expect(
      screen.getByText(
        'Logging a lift your plan doesn’t have is on the web for now. To add a lift to this workout here, use Manage Lifts at the top.',
      ),
    ).toBeTruthy();
  });
});

describe('guidance after a program switch (#3169)', () => {
  // spec: requirement-358
  it('says which lifts have no training max, and asks what is lifted for the reps', async () => {
    api.maxes = ['Pull-up', 'Deadlift'];
    await show();
    const card = within(screen.getByTestId('no-max-card'));
    expect(
      card.getByText('Squat has no training max in this program yet, so its weights show 0 lbs. Enter what you lift for the reps asked, and the app works out its max from it.'),
    ).toBeTruthy();
    // A row planned at the whole max: the weight is the max.
    fireEvent.changeText(card.getByLabelText('Squat: what do you lift for 5? (lbs)'), '250');
    fireEvent.press(card.getByRole('button', { name: 'Set Squat weight' }));
    await waitFor(() => expect(api.maxWrites).toEqual([{ maxes: [{ lift: 'Squat', weight: 250, unit: 'lbs' }] }]));
    await waitFor(() => expect(screen.queryByTestId('no-max-card') === null).toBe(true));
    expect(squatSet(1).getByText('Planned: 5 × 250 lbs')).toBeTruthy();
  });

  // spec: requirement-358
  it('works the max back from the share of it the sets are planned at (#3544)', async () => {
    api.maxes = ['Pull-up', 'Deadlift'];
    // 5/3/1 Boring But Big's accessory shape: 5 × 10 at 2/3 of the max.
    api.specs = [row('Squat', 0, { sets: 5, reps: 10, loadPct: 2 / 3 }), ...SPECS.slice(1)];
    await show();
    const card = within(screen.getByTestId('no-max-card'));
    fireEvent.changeText(card.getByLabelText('Squat: what do you lift for 10? (lbs)'), '100');
    fireEvent.press(card.getByRole('button', { name: 'Set Squat weight' }));
    await waitFor(() => expect(api.maxWrites).toEqual([{ maxes: [{ lift: 'Squat', weight: 150, unit: 'lbs' }] }]));
    await waitFor(() => expect(screen.queryByTestId('no-max-card') === null).toBe(true));
    expect(squatSet(1).getByText('Planned: 10 × 100 lbs')).toBeTruthy();
    expect(squatSet(5).getByText('Planned: 10 × 100 lbs')).toBeTruthy();
  });

  // The usability run found nothing changed after Set until the slow re-read ended (#3169).
  it('says the max is saved while the workout is planned again', async () => {
    const onSaved = jest.fn();
    render(
      <ThemeProvider>
        <NoMaxCard program={PROGRAM} lifts={[{ lift: 'Squat', name: 'Squat', share: 2 / 3, reps: 10 }]} unit="lbs" onSaved={onSaved} />
      </ThemeProvider>,
    );
    fireEvent.changeText(screen.getByLabelText('Squat: what do you lift for 10? (lbs)'), '105');
    fireEvent.press(screen.getByRole('button', { name: 'Set Squat weight' }));
    // The max it saved, so the lifter can see what the sets plan from (#3544).
    expect(await screen.findByText('Saved a training max of 157.5 lbs. Planning Squat’s sets…')).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('says nothing about maxes when every lift has one', async () => {
    await show();
    expect(screen.queryByTestId('no-max-card')).toBeNull();
  });

  // spec: requirement-343
  it('names the program, and leaves the name out when it can’t be read', async () => {
    await show();
    expect(screen.getByText('Program: My Strength Program')).toBeTruthy();
    screen.unmount();
    api.programs = null;
    await show();
    expect(screen.queryByText(/^Program:/)).toBeNull();
  });

  // spec: requirement-344
  it('says a later workout is the next one and when it is planned', async () => {
    const [y, m, d] = localToday().split('-').map(Number) as [number, number, number];
    const later = new Date(Date.UTC(y, m - 1, d + 2)).toISOString().slice(0, 10);
    api.completed = [1];
    api.ended = [1];
    api.dates = { 2: later };
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    await screen.findByRole('header', { name: 'Workout 2 · Week 1' });
    expect(screen.getByText(/^Nothing is due today\. This is your next workout, planned for /)).toBeTruthy();
  });

  it('says nothing more for today’s workout', async () => {
    await show();
    expect(screen.queryByText(/Nothing is due today/)).toBeNull();
  });

  // spec: requirement-345
  it('names a lift’s second block in the day, so it doesn’t read as a copy', async () => {
    api.pullUp = false;
    api.specs = [row('Squat', 0, { amrap: true }), row('Squat', 0, { order: 2, sets: 5, reps: 10, loadPct: 0.5 }), row('Deadlift', 2)];
    api.extraLifts = [{ lift: 'Squat', occurrence: 1, sets: [], planned: true }];
    await show();
    expect(screen.getByRole('header', { name: 'Squat' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Squat, block 2' })).toBeTruthy();
  });

  it('asks once for a repeated lift’s missing max, under the lift’s own name', async () => {
    api.pullUp = false;
    api.maxes = ['Deadlift'];
    api.specs = [row('Squat', 0, { amrap: true }), row('Squat', 0, { order: 2, sets: 5, reps: 10, loadPct: 0.5 }), row('Deadlift', 2)];
    api.extraLifts = [{ lift: 'Squat', occurrence: 1, sets: [], planned: true }];
    await show();
    const card = within(screen.getByTestId('no-max-card'));
    expect(card.getAllByLabelText(/what do you lift for/)).toHaveLength(1);
    // Asked about the first slot, the AMRAP 3 × 5 at the whole max.
    expect(card.getByLabelText('Squat: what do you lift for 5? (lbs)')).toBeTruthy();
  });
});
