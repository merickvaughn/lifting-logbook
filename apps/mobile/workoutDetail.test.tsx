import { localToday } from '@lifting-logbook/core';
import type { WorkoutResponse } from '@lifting-logbook/types';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import WorkoutDetailScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/index';
import ManageLiftsScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index';
import RootLayout from './app/_layout';
import { install, PROGRAM, type WorkoutApi } from './workoutApi.stub';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

// The workout detail screen (#3420), over the workout screen's stubbed API: workout 1 is today's
// Squat (300 max, warm-ups at 40% and 50%, three sets of 5) and a capped Pull-up, workout 2 a
// Deadlift. `patch` changes what the workout read returns.

// spec: requirement-340

let api: WorkoutApi;
/** Fields merged into each workout read, as the API would return them. */
let patch: Partial<WorkoutResponse>;
/** The lifter's phases, or a failed read. */
let phases: unknown[] | 'fails';
/** Makes workout reads answer 404, as for a workout the program doesn't have. */
let missing: boolean;

beforeEach(() => {
  api = install();
  patch = {};
  phases = 'fails';
  missing = false;
  const stub = global.fetch;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/phases')) {
      if (phases === 'fails') return new Response('{}', { status: 500 });
      return new Response(JSON.stringify(phases), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes(`/programs/${PROGRAM}/workouts/`) && !init?.method) {
      if (missing) return new Response(JSON.stringify({ statusCode: 404, message: 'Not Found' }), { status: 404 });
      const response = await stub(input as RequestInfo, init);
      if (!response.ok) return response;
      const workout = { ...((await response.json()) as WorkoutResponse), ...patch };
      return new Response(JSON.stringify(workout), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return stub(input as RequestInfo, init);
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/workout': () => null,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/index': WorkoutDetailScreen,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index': ManageLiftsScreen,
};

async function openDetail(workoutNum: number, current = false) {
  renderRouter(ROUTES, { initialUrl: `/macrocycle/1/workout/${workoutNum}${current ? '?current=1' : ''}` });
  return within(await screen.findByTestId('workout-detail-header'));
}

const summary = () => within(screen.getByTestId('workout-summary'));

describe('Workout detail', () => {
  it('shows a planned workout: its day, week, status, summary and each lift’s sets', async () => {
    const header = await openDetail(2);
    expect(header.getByText(localToday())).toBeTruthy();
    expect(header.getByText(/^Week 1/)).toBeTruthy();
    expect(header.getByText('Upcoming')).toBeTruthy();
    expect(header.queryByText(/Reason for skipping/)).toBeNull();
    // Two warm-ups and three working sets.
    expect(summary().getByText('Total Lifts: 1')).toBeTruthy();
    expect(summary().getByText('Total Sets: 5')).toBeTruthy();
    const lift = within(screen.getByTestId('lift-Deadlift'));
    expect(lift.getByText('Deadlift')).toBeTruthy();
    expect(lift.getByText('Training max: 300 lbs')).toBeTruthy();
    expect(lift.getByText('2 warm-up • 3 working')).toBeTruthy();
    expect(lift.getByText('Warm-up')).toBeTruthy();
    expect(lift.getByText('Working Sets')).toBeTruthy();
    // Warm-ups at 40% and 50% of the 300 max, then the three working sets.
    expect(lift.getAllByText(/ × \d+$/).map((t) => t.props.children)).toEqual([
      '120 lbs × 5',
      '150 lbs × 4',
      '300 lbs × 5',
      '300 lbs × 5',
      '300 lbs × 5',
    ]);
    expect(lift.queryByText('Logged')).toBeNull();
  });

  it('shows a partly logged workout: its logged sets marked and counted', async () => {
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    const header = await openDetail(1);
    expect(header.getByText('In progress')).toBeTruthy();
    // Squat's and the Pull-up's three working sets each, one logged.
    expect(summary().getByText('Sets Logged: 1 of 6')).toBeTruthy();
    const squat = within(screen.getByTestId('lift-Squat'));
    expect(squat.getAllByText('Logged')).toHaveLength(1);
    expect(within(screen.getByTestId('lift-Pull-up')).queryByText('Logged')).toBeNull();
  });

  it('shows a skipped workout with its reason', async () => {
    patch = { skipped: true, skipReason: 'Travelling' };
    const header = await openDetail(2, true);
    expect(header.getByText('Skipped')).toBeTruthy();
    expect(header.getByText('Reason for skipping: Travelling')).toBeTruthy();
    // Nothing left to log on a skipped workout, even the Workout tab's.
    expect(screen.queryByRole('button', { name: /Logging$/ })).toBeNull();
  });

  it('says a rescheduled workout is on its moved day, and the day’s phases', async () => {
    const moved = '2099-01-05';
    patch = { overrideDate: moved };
    phases = [{ id: 'p-1', setting: 'diet', phase: 'cut', startDate: '2026-12-01', endDate: null }];
    const header = await openDetail(2);
    expect(header.getByText(moved, { exact: false })).toBeTruthy();
    expect(header.getByText('(rescheduled)', { exact: false })).toBeTruthy();
    await waitFor(() => expect(header.getByText(/cut/i)).toBeTruthy());
  });

  it('offers Start Logging on the Workout tab’s workout, which opens the tab', async () => {
    const navigate = jest.spyOn(router, 'navigate');
    await openDetail(2, true);
    fireEvent.press(screen.getByRole('button', { name: 'Start Logging' }));
    expect(navigate).toHaveBeenCalledWith('/workout');
  });

  it('offers Continue Logging on the Workout tab’s workout once it’s under way', async () => {
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    await openDetail(1, true);
    expect(screen.getByRole('button', { name: 'Continue Logging' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start Logging' })).toBeNull();
  });

  it('offers no logging on another workout until the Workout tab can open it (#3199)', async () => {
    await openDetail(2);
    expect(screen.queryByRole('button', { name: /Logging$/ })).toBeNull();
  });

  it('opens the phone’s Manage Lifts for the workout', async () => {
    const rendered = renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2' });
    await screen.findByTestId('workout-detail-header');
    fireEvent.press(screen.getByRole('button', { name: 'Manage Lifts' }));
    expect(await screen.findByTestId('manage-lifts-screen')).toBeTruthy();
    expect(rendered.getPathname()).toBe('/macrocycle/1/workout/2/manage-lifts');
  });

  it('opens a lift’s history on the web until the phone has its own', async () => {
    await openDetail(2);
    fireEvent.press(screen.getByRole('link', { name: 'History, Deadlift' }));
    expect(String(jest.mocked(Linking.openURL).mock.calls.at(-1)?.[0])).toContain('/macrocycle/1/workout/2/detail/Deadlift');
  });

  it('says so when the program has no such workout', async () => {
    missing = true;
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/9' });
    expect(await screen.findByText('Your program has no workout 9.')).toBeTruthy();
  });

  it('offers to read again when the workout can’t be read', async () => {
    api.readFails = true;
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2' });
    expect(await screen.findByText('Couldn’t load this workout. Check your connection and try again.')).toBeTruthy();
    api.readFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('workout-detail-header')).toBeTruthy();
  });
});
