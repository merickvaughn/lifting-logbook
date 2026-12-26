import { localToday } from '@lifting-logbook/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, AppState, Linking } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import HomeScreen from './app/(authed)/index';
import WorkoutScreen from './app/(authed)/workout';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
import { ThemeProvider } from './theme';
import { install, PROGRAM, type WorkoutApi } from './workoutApi.stub';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const WEB = ENVIRONMENTS.staging.webUrl;
const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  resetClerk();
  api = install();
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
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

const squatSet = (n: number) => within(screen.getByTestId(`set-row-Set ${n}`));

describe('the workout screen (#3054)', () => {
  it('opens from home under its own header', async () => {
    const router = renderRouter(
      { _layout: RootLayout, '(authed)/_layout': AuthedLayout, '(authed)/index': HomeScreen, '(authed)/workout': WorkoutScreen },
      { initialUrl: '/' },
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Current workout' }));
    expect(await screen.findByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    expect(router.getPathname()).toBe('/workout');
    const headers = screen.root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) => String(n.type) === 'RNSScreenStackHeaderConfig' && n.props.title === 'Workout',
    );
    expect(headers.map((h: { props: { hidden?: boolean } }) => h.props.hidden ?? false)).toEqual([false]);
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
    expect(squatSet(1).getByLabelText('Set 1 weight (lbs)').props.value).toBe('300');
    expect(squatSet(1).getByLabelText('Set 1 reps').props.value).toBe('5');
  });

  it('sends a lift the phone can’t log yet to the workout on the web', async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Pull-up' })).toBeTruthy();
    expect(screen.getByText('Part of a superset or circuit. Log it on the web for now.')).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Log Pull-up on the web' }));
    expect(Linking.openURL).toHaveBeenCalledWith(`${WEB}/macrocycle/1/workout/1`);
  });

  it('logs a set and shows it logged', async () => {
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Set 1 reps'), '6');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 300 lbs × 6')).toBeTruthy();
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
    expect(squatSet(2).getByRole('button', { name: 'Log set 2' })).toBeTruthy();
  });

  it('keeps a failed set with its error, and Retry sends it again under the same key', async () => {
    api.logAnswer = 'offline';
    await show();
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Log set 2' }));
    expect(await squatSet(2).findByText('Couldn’t log this set. Check your connection and try again.')).toBeTruthy();
    // The typed values stay.
    expect(squatSet(2).getByLabelText('Set 2 weight (lbs)').props.value).toBe('300');
    api.logAnswer = 'ok';
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Retry set 2' }));
    expect(await squatSet(2).findByText('✓ Logged 300 lbs × 5')).toBeTruthy();
    expect(api.logs).toHaveLength(2);
    expect(api.logs[1]?.key).toBe(api.logs[0]?.key);
  });

  it('shows the API’s words for a set it refuses, and a changed set gets a new key', async () => {
    api.logAnswer = 'refused';
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Set 1 reps'), '500');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log set 1' }));
    expect(await squatSet(1).findByText('Reps must be at most 100.')).toBeTruthy();
    api.logAnswer = 'ok';
    fireEvent.changeText(squatSet(1).getByLabelText('Set 1 reps'), '5');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 300 lbs × 5')).toBeTruthy();
    expect(api.logs[1]?.key).not.toBe(api.logs[0]?.key);
  });

  it('says what to type when a set can’t be logged as typed, and sends nothing', async () => {
    await show();
    fireEvent.changeText(squatSet(1).getByLabelText('Set 1 reps'), '');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log set 1' }));
    expect(await squatSet(1).findByText('Enter a weight of 0 or more and reps above 0.')).toBeTruthy();
    expect(api.logs).toHaveLength(0);
  });

  it('shows a set the workout already has as logged', async () => {
    api.squatSets = [{ id: 'r1', setNum: 1, weight: 295, reps: 7, amrap: false, notes: '' }];
    await show();
    expect(squatSet(1).getByText('✓ Logged 295 lbs × 7')).toBeTruthy();
    expect(squatSet(1).queryByRole('button', { name: 'Log set 1' })).toBeNull();
  });

  it('keeps the workout on screen when it reads again, with its logged and typed sets', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log set 1' }));
    await squatSet(1).findByText('✓ Logged 300 lbs × 5');
    fireEvent.changeText(squatSet(2).getByLabelText('Set 2 reps'), '4');
    // The dashboard now counts workout 1 done, and on another day it isn't today's.
    api.completed = [1];
    api.squatSets = [{ id: 'rec-1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '' }];
    const change = (state: string) =>
      listen.mock.calls.forEach(([event, tell]) => event === 'change' && (tell as (s: string) => void)(state));
    act(() => change('background'));
    act(() => change('active'));
    await waitFor(() => expect(jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).includes('/workouts/')).length).toBe(2));
    expect(await screen.findByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    expect(squatSet(1).getByText('✓ Logged 300 lbs × 5')).toBeTruthy();
    expect(squatSet(2).getByLabelText('Set 2 reps').props.value).toBe('4');
  });

  it('opens the next workout once the last one was logged on an earlier day', async () => {
    api.completed = [1];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Deadlift' })).toBeTruthy();
  });

  it('says so when no workout is left, and links the macrocycle on the web', async () => {
    api.completed = [1, 2];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('header', { name: 'No workout to log' })).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Open your macrocycle on the web' }));
    expect(Linking.openURL).toHaveBeenCalledWith(`${WEB}/macrocycle/1`);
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
