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
/** Whether the custom lifts read fails; otherwise `c-1` is the lifter's Yoke Walk. */
let customFails: boolean;
/** Whether the dashboard read, which says which workout the Workout tab opens, fails. */
let dashboardFails: boolean;
/** A workout whose read fails, though the others answer. */
let failingWorkout: number | undefined;

beforeEach(() => {
  api = install();
  patch = {};
  phases = 'fails';
  missing = false;
  customFails = false;
  dashboardFails = false;
  failingWorkout = undefined;
  const stub = global.fetch;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (dashboardFails && url.endsWith('/macrocycles/current')) return new Response('{}', { status: 500 });
    if (failingWorkout !== undefined && url.endsWith(`/workouts/${failingWorkout}`)) return new Response('{}', { status: 500 });
    if (url.includes('/lifts/custom')) {
      if (customFails) return new Response('{}', { status: 500 });
      const yoke = [{ id: 'c-1', name: 'Yoke Walk', isCustom: true, createdAt: '2026-01-01' }];
      return new Response(JSON.stringify(yoke), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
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
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/lift/[lift]': () => null,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index': ManageLiftsScreen,
};

/** Workout 1 logged and ended, so workout 2 is the one the Workout tab opens. */
function workoutOneDone() {
  api.completed = [1];
  api.ended = [1];
}

async function openDetail(workoutNum: number) {
  renderRouter(ROUTES, { initialUrl: `/macrocycle/1/workout/${workoutNum}` });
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
    const lift = within(screen.getByTestId('lift-0-Deadlift'));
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
    expect(lift.queryByText(/^No training max/)).toBeNull();
  });

  it('says why a lift with no training max reads 0 (#3493)', async () => {
    api.maxes = ['Squat', 'Pull-up', 'Bench Press'];
    await openDetail(2);
    const lift = within(screen.getByTestId('lift-0-Deadlift'));
    expect(lift.queryByText(/^Training max:/)).toBeNull();
    // Only the Workout tab sets a max for a lift with none: Settings lists no field for it (#3493).
    expect(
      lift.getByText('No training max in this program yet, so its weights show 0 lbs. The Workout tab asks for it when this workout is up.'),
    ).toBeTruthy();
  });

  it('shows a partly logged workout: its logged sets marked and counted', async () => {
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    const header = await openDetail(1);
    expect(header.getByText('In progress')).toBeTruthy();
    // Squat's and the Pull-up's three working sets each, one logged.
    expect(summary().getByText('Sets Logged: 1 of 6')).toBeTruthy();
    const squat = within(screen.getByTestId('lift-0-Squat'));
    expect(squat.getAllByText('Logged')).toHaveLength(1);
    expect(within(screen.getByTestId('lift-1-Pull-up')).queryByText('Logged')).toBeNull();
  });

  it('shows a skipped workout with its reason', async () => {
    patch = { skipped: true, skipReason: 'Travelling' };
    workoutOneDone();
    const header = await openDetail(2);
    expect(header.getByText('Skipped')).toBeTruthy();
    expect(header.getByText('Reason for skipping: Travelling')).toBeTruthy();
    // Nothing left to log on a skipped workout, even the Workout tab's.
    expect(screen.queryByRole('button', { name: /Logging$/ })).toBeNull();
  });

  // spec: requirement-320
  it.each([
    [{ skipReasonCode: 'injury', skipReason: 'Tweaked a knee' }, 'Reason for skipping: Injury: Tweaked a knee'],
    [{ skipReasonCode: 'schedule_conflict' }, 'Reason for skipping: Schedule conflict'],
  ] as const)('shows the reason chosen on the web, with its note (#3489)', async (skip, shown) => {
    patch = { skipped: true, ...skip };
    workoutOneDone();
    const header = await openDetail(2);
    expect(header.getByText(shown)).toBeTruthy();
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
    workoutOneDone();
    await openDetail(2);
    fireEvent.press(screen.getByRole('button', { name: 'Start Logging' }));
    expect(navigate).toHaveBeenCalledWith('/workout');
  });

  it('offers Continue Logging on the Workout tab’s workout once it’s under way', async () => {
    api.completed = [1];
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    await openDetail(1);
    expect(screen.getByRole('button', { name: 'Continue Logging' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start Logging' })).toBeNull();
  });

  it('offers no logging on another workout until the Workout tab can open it (#3199)', async () => {
    await openDetail(2);
    expect(screen.queryByRole('button', { name: /Logging$/ })).toBeNull();
  });

  it('offers no logging on a workout the lifter ended, once the next is the Workout tab’s', async () => {
    workoutOneDone();
    await openDetail(1);
    expect(screen.queryByRole('button', { name: /Logging$/ })).toBeNull();
  });

  it('offers no logging when it can’t tell the Workout tab’s workout', async () => {
    workoutOneDone();
    dashboardFails = true;
    await openDetail(2);
    expect(screen.getByRole('button', { name: 'Manage Lifts' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Logging$/ })).toBeNull();
  });

  it('takes Up next as the Workout tab’s when the workout under way can’t be read', async () => {
    api.completed = [1];
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    failingWorkout = 1;
    await openDetail(2);
    expect(screen.getByRole('button', { name: 'Start Logging' })).toBeTruthy();
  });

  it('opens the phone’s Manage Lifts for the workout', async () => {
    const rendered = renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2' });
    await screen.findByTestId('workout-detail-header');
    fireEvent.press(screen.getByRole('button', { name: 'Manage Lifts' }));
    expect(await screen.findByTestId('manage-lifts-screen')).toBeTruthy();
    expect(rendered.getPathname()).toBe('/macrocycle/1/workout/2/manage-lifts');
  });

  it('opens a lift’s history in the app (#3423)', async () => {
    const rendered = renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2' });
    await screen.findByTestId('workout-detail-header');
    fireEvent.press(screen.getByRole('button', { name: 'History, Deadlift' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/macrocycle/1/workout/2/lift/Deadlift'));
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('says so when the program has no such workout', async () => {
    missing = true;
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/9' });
    expect(await screen.findByText('Your program has no workout 9.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });

  it('reads nothing for a number no workout can have', async () => {
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/abc' });
    expect(await screen.findByText('Your program has no workout abc.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).includes('/workouts/'))).toBe(false);
  });

  it('follows a link to an older macrocycle to the current one, as the web does (#1198)', async () => {
    const rendered = renderRouter(ROUTES, { initialUrl: '/macrocycle/7/workout/2' });
    await screen.findByTestId('workout-detail-header');
    await waitFor(() => expect(rendered.getPathname()).toBe('/macrocycle/1/workout/2'));
  });
});

describe('Workout detail when an optional read fails', () => {
  /** Workout 2's Deadlift row, the stub's third. */
  const deadliftRow = () => {
    const row = api.specs[2];
    if (row?.lift !== 'Deadlift') throw new Error('the stub’s third row is no longer Deadlift');
    return row;
  };
  /** Workout 2 with a Dip (a bodyweight lift) after its Deadlift. */
  const withDip = () => {
    api.specs = [...api.specs, { ...deadliftRow(), lift: 'Dip', order: 2 }];
    api.nextLifts = [...api.nextLifts, { lift: 'Dip', sets: [], planned: true }];
  };

  it('shows a bodyweight lift’s added weight with the day’s weigh-in', async () => {
    withDip();
    api.weighIn = 180;
    await openDetail(2);
    expect(within(screen.getByTestId('lift-1-Dip')).queryByText(/body weight not logged/)).toBeNull();
    // The Dip has no training max, but its 0 reads as body weight, so it gets no no-max line (#3493).
    expect(within(screen.getByTestId('lift-1-Dip')).queryByText(/^No training max/)).toBeNull();
  });

  it('says a bodyweight lift has no weigh-in when it can’t be read', async () => {
    withDip();
    api.weighIn = 'fails';
    await openDetail(2);
    expect(within(screen.getByTestId('lift-1-Dip')).getAllByText(/body weight not logged/).length).toBeGreaterThan(0);
  });

  it('names a custom lift by its name', async () => {
    api.nextLifts = [{ lift: 'c-1', sets: [], planned: true }];
    await openDetail(2);
    expect(within(screen.getByTestId('lift-0-c-1')).getByText('Yoke Walk')).toBeTruthy();
  });

  it('shows a custom lift by its id when the custom lifts don’t load', async () => {
    customFails = true;
    api.nextLifts = [{ lift: 'c-1', sets: [], planned: true }];
    await openDetail(2);
    expect(within(screen.getByTestId('lift-0-c-1')).getByText('c-1')).toBeTruthy();
  });

  it('names a complex slot as unknown when the complexes don’t load', async () => {
    api.specs = [...api.specs.slice(0, 2), { ...deadliftRow(), lift: 'complex:5d1e' }];
    api.nextLifts = [{ lift: 'complex:5d1e', sets: [], planned: true }];
    api.complexesFail = true;
    await openDetail(2);
    expect(screen.getByText('Unknown complex')).toBeTruthy();
  });

  it('plans by the row when the lift settings don’t load', async () => {
    api.nextLifts = [...api.nextLifts, { lift: 'Squat', sets: [], planned: true, added: true }];
    api.metadataFails = true;
    await openDetail(2);
    expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).endsWith('/lifts/metadata'))).toBe(true);
    expect(within(screen.getByTestId('lift-1-Squat')).getByText('Squat')).toBeTruthy();
  });

  it('shows no phase tag when the phases don’t load', async () => {
    const header = await openDetail(2);
    expect(header.queryByText(/cut/i)).toBeNull();
    expect(header.getByText('Upcoming')).toBeTruthy();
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

// spec: requirement-31, requirement-320
describe('Skipping a workout on its detail screen (#3575)', () => {
  /** Each skip write the screen sent to workout 2. */
  let sent: { method: string; body: unknown; macrocycleId: string | null }[];
  /** How the next skip write is answered: stored, a failed connection, or a moved macrocycle. */
  let answer: 'ok' | 'fails' | 'moved';

  beforeEach(() => {
    sent = [];
    answer = 'ok';
    const previous = global.fetch;
    global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
      if (!String(input).endsWith('/macrocycles/1/workouts/2/skip')) return previous(input as RequestInfo, init);
      const method = init?.method ?? 'GET';
      sent.push({
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        macrocycleId: new Headers(init?.headers).get('X-Macrocycle-Id'),
      });
      if (answer === 'fails') return new Response('{}', { status: 500 });
      if (answer === 'moved') {
        const body = { statusCode: 409, message: 'The macrocycle moved.', code: 'macrocycle-moved' };
        return new Response(JSON.stringify(body), { status: 409, headers: { 'Content-Type': 'application/json' } });
      }
      // The workout reads back as the API stores it.
      const sentBody = (sent[sent.length - 1]?.body ?? {}) as { reason?: string; reasonCode?: string };
      patch =
        method === 'POST'
          ? {
              skipped: true,
              ...(sentBody.reasonCode !== undefined && { skipReasonCode: sentBody.reasonCode as WorkoutResponse['skipReasonCode'] }),
              ...(sentBody.reason !== undefined && { skipReason: sentBody.reason }),
            }
          : {};
      return new Response(null, { status: 204 });
    }) as typeof fetch;
  });

  const skipForm = () => within(screen.getByTestId('skip-form'));

  it('offers no skip on a workout with sets logged', async () => {
    api.completed = [1];
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    await openDetail(1);
    expect(screen.queryByTestId('skip-form')).toBeNull();
  });

  it('skips with a reason and a note, then shows the reason and offers Undo Skip', async () => {
    workoutOneDone();
    await openDetail(2);
    fireEvent.press(skipForm().getByRole('button', { name: 'Mark as Skipped' }));
    // The phone has no screen called the dashboard; Today is where the skip shows.
    expect(skipForm().getByText(/^Today will show this workout as skipped\./)).toBeTruthy();
    // No reason, then the six compliance reasons.
    expect(skipForm().getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual([
      'No reason',
      'Injury',
      'Excessive fatigue',
      'Illness',
      'Travel',
      'Schedule conflict',
      'Other',
    ]);
    fireEvent.press(skipForm().getByRole('radio', { name: 'Illness' }));
    fireEvent.changeText(skipForm().getByLabelText('Note (optional)'), '  Flu  ');
    fireEvent.press(skipForm().getByRole('button', { name: 'Skip Workout' }));
    const header = within(screen.getByTestId('workout-detail-header'));
    expect(await header.findByText('Reason for skipping: Illness: Flu')).toBeTruthy();
    expect(header.getByText('Skipped')).toBeTruthy();
    expect(sent).toEqual([{ method: 'POST', body: { reason: 'Flu', reasonCode: 'illness' }, macrocycleId: 'mc-1' }]);
    expect(skipForm().getByText('Workout skipped.')).toBeTruthy();
    expect(skipForm().getByRole('button', { name: 'Undo Skip' })).toBeTruthy();
    // The confirmation sits above the button, clear of the gesture bar at the page's foot.
    const form = JSON.stringify(screen.toJSON());
    expect(form.indexOf('Workout skipped.')).toBeLessThan(form.indexOf('Undo Skip'));
  });

  it('skips with neither a reason nor a note', async () => {
    workoutOneDone();
    await openDetail(2);
    fireEvent.press(skipForm().getByRole('button', { name: 'Mark as Skipped' }));
    fireEvent.press(skipForm().getByRole('button', { name: 'Skip Workout' }));
    expect(await within(screen.getByTestId('workout-detail-header')).findByText('Skipped')).toBeTruthy();
    expect(sent).toEqual([{ method: 'POST', body: {}, macrocycleId: 'mc-1' }]);
  });

  it('undoes a skip, which returns the workout to Upcoming', async () => {
    patch = { skipped: true, skipReasonCode: 'travel' };
    workoutOneDone();
    await openDetail(2);
    fireEvent.press(skipForm().getByRole('button', { name: 'Undo Skip' }));
    expect(skipForm().getByText(/Any reason you gave is removed\./)).toBeTruthy();
    fireEvent.press(skipForm().getByRole('button', { name: 'Undo Skip' }));
    const header = within(screen.getByTestId('workout-detail-header'));
    expect(await header.findByText('Upcoming')).toBeTruthy();
    expect(header.queryByText(/Reason for skipping/)).toBeNull();
    expect(sent).toEqual([{ method: 'DELETE', body: undefined, macrocycleId: 'mc-1' }]);
    expect(skipForm().getByText('Skip undone.')).toBeTruthy();
  });

  it('says so when the skip fails, and keeps the form open with its choice', async () => {
    answer = 'fails';
    workoutOneDone();
    await openDetail(2);
    fireEvent.press(skipForm().getByRole('button', { name: 'Mark as Skipped' }));
    fireEvent.press(skipForm().getByRole('radio', { name: 'Travel' }));
    fireEvent.press(skipForm().getByRole('button', { name: 'Skip Workout' }));
    expect(await skipForm().findByText('Couldn’t skip the workout. Check your connection and try again.')).toBeTruthy();
    expect(skipForm().getByRole('radio', { name: 'Travel' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(within(screen.getByTestId('workout-detail-header')).getByText('Upcoming')).toBeTruthy();
  });

  it('reads the workout again when its macrocycle changed, and says nothing was saved', async () => {
    answer = 'moved';
    workoutOneDone();
    await openDetail(2);
    const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url, init]) => String(url).endsWith('/workouts/2') && !init?.method).length;
    const before = reads();
    fireEvent.press(skipForm().getByRole('button', { name: 'Mark as Skipped' }));
    fireEvent.press(skipForm().getByRole('button', { name: 'Skip Workout' }));
    expect(await skipForm().findByText(/This workout changed since it was opened, so nothing was saved\./)).toBeTruthy();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });
});
