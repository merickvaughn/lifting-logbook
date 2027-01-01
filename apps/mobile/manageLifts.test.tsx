import { localToday } from '@lifting-logbook/core';
import type { WorkoutLiftResponse, WorkoutResponse } from '@lifting-logbook/types';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import ManageLiftsScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index';
import EditLiftScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/edit/[lift]';
import PickLiftScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/pick';
import RootLayout from './app/_layout';
import { LiftPicker } from './components/LiftPicker';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// The native module isn't there under Jest; the platform's own random UUID stands in, as in workout.test.tsx.
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const PROGRAM = '5-3-1';
const CATALOG = ['Back Squat', 'Bench Press', 'Lat Pulldown', 'Romanian Deadlift', 'Dips'];

/** The workout's lifts, as the API lists them; changed by the writes the stub accepts. */
let lifts: WorkoutLiftResponse[];
/** How the next lift-override write answers. */
let writeAnswer: 'ok' | 'offline' | 'limit' | 'moved' | 'in-use';
/** The lifter's equipment, or none saved. */
let equipment: string[] | null;
let readFails: boolean;
/** Whether the custom lifts or the equipment can't be read: rows and picker fall back, as on the web. */
let customFails: boolean;
let equipmentFails: boolean;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The lift-override writes sent: body, idempotency key and macrocycle id. */
const writes = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => {
      const headers = new Headers(init?.headers);
      return {
        path: String(url).replace(/^.*\/v1/, ''),
        body: JSON.parse(String(init?.body)),
        key: headers.get('Idempotency-Key'),
        macrocycleId: headers.get('X-Macrocycle-Id'),
      };
    });

beforeEach(() => {
  lifts = [
    { lift: 'Back Squat', sets: [], planned: true },
    { lift: 'Bench Press', sets: [], planned: true },
    { lift: 'Bench Press', sets: [], planned: true, occurrence: 1 },
    { lift: 'c-1', sets: [], planned: false },
  ];
  writeAnswer = 'ok';
  equipment = null;
  readFails = false;
  customFails = false;
  equipmentFails = false;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: PROGRAM, unit: 'lbs', defaultProgression: null, defaultWeightIncrement: null });
    if (url.includes('/lifts/custom')) {
      if (customFails) return json({ code: 'internal-error', message: 'x' }, 500);
      return json([{ id: 'c-1', name: 'Yoke Walk', isCustom: true, createdAt: '2026-01-01' }]);
    }
    if (url.endsWith(`/programs/${PROGRAM}/lifts`)) return json(CATALOG);
    if (url.endsWith('/equipment')) return equipmentFails ? json({ code: 'internal-error', message: 'x' }, 500) : json({ equipment });
    if (method === 'POST' && url.endsWith('/lift-overrides')) {
      if (writeAnswer === 'offline') throw new TypeError('Network request failed');
      if (writeAnswer === 'limit') {
        return json({ statusCode: 409, code: 'lift-override-limit', message: 'This workout already lists Dips 6 times.' }, 409);
      }
      if (writeAnswer === 'moved') return json({ statusCode: 409, code: 'macrocycle-moved', message: 'Reload the page.', macrocycleNum: 2 }, 409);
      if (writeAnswer === 'in-use') return json({ statusCode: 409, code: 'idempotency-key-in-use', message: 'In progress.' }, 409);
      const body = JSON.parse(String(init?.body));
      if (body.action === 'add') lifts = [...lifts, { lift: body.lift, sets: [], planned: true }];
      if (body.action === 'remove') {
        const i = lifts.findIndex((l) => l.lift === body.lift && (l.occurrence ?? 0) === (body.occurrence ?? 0));
        lifts = lifts.filter((_, j) => j !== i);
      }
      if (body.action === 'replace') {
        lifts = lifts.map((l) =>
          l.lift === body.lift && (l.occurrence ?? 0) === (body.occurrence ?? 0) ? { lift: body.replacedBy, sets: [], planned: true } : l,
        );
      }
      return json({ id: 'o-1', ...body }, 201);
    }
    if (url.endsWith(`/programs/${PROGRAM}/workouts/2`)) {
      if (readFails) return json({ code: 'internal-error', message: 'x' }, 500);
      const workout: WorkoutResponse = {
        program: PROGRAM,
        macrocycleNum: 1,
        macrocycleId: 'mc-1',
        workoutNum: 2,
        week: 1,
        offset: 2,
        date: localToday(),
        skipped: false,
        lifts,
      } as WorkoutResponse;
      return json(workout);
    }
    if (url.includes(`/programs/${PROGRAM}/workouts/`)) return json({ statusCode: 404, message: 'Not Found' }, 404);
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index': ManageLiftsScreen,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/pick': PickLiftScreen,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/edit/[lift]': EditLiftScreen,
};

async function openManageLifts() {
  const router = renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2/manage-lifts' });
  await screen.findByText('Yoke Walk');
  return router;
}

/** The lift names Manage Lifts lists, in order. */
const listed = () =>
  within(screen.getByLabelText('This workout’s lifts'))
    .getAllByText(/^(Back Squat|Bench Press|Yoke Walk|Dips|Romanian Deadlift)$/)
    .map((t) => t.props.children as string);

// spec: requirement-41
describe('Manage Lifts on the phone (#3168)', () => {
  it('lists the workout’s lifts by name, a custom lift by its own, with Replace and Remove naming each row', async () => {
    await openManageLifts();
    expect(screen.getByText('Workout 2 · Week 1')).toBeTruthy();
    expect(listed()).toEqual(['Back Squat', 'Bench Press', 'Bench Press', 'Yoke Walk']);
    // A lift planned twice says which one each button acts on (#1868).
    expect(screen.getByRole('button', { name: 'Replace Bench Press (2 of 2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Bench Press (1 of 2) from this workout' })).toBeTruthy();
    // Each row with no set logged says so, in words that don't claim its sets are planned (#3330).
    expect(screen.getAllByText('not started')).toHaveLength(3);
  });

  it('removes only the row pressed, by its occurrence, and says so', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Bench Press (2 of 2) from this workout' }));
    expect(await screen.findByText('Removed Bench Press (2 of 2).')).toBeTruthy();
    expect(writes()).toEqual([
      {
        path: `/programs/${PROGRAM}/macrocycles/1/workouts/2/lift-overrides`,
        body: { action: 'remove', lift: 'Bench Press', occurrence: 1 },
        key: null,
        macrocycleId: 'mc-1',
      },
    ]);
    await waitFor(() => expect(listed()).toEqual(['Back Squat', 'Bench Press', 'Yoke Walk']));
  });

  it('shows the API’s words for a refused remove, and a connection message otherwise', async () => {
    await openManageLifts();
    writeAnswer = 'limit';
    fireEvent.press(screen.getByRole('button', { name: 'Remove Back Squat from this workout' }));
    expect(await screen.findByText('This workout already lists Dips 6 times.')).toBeTruthy();
    writeAnswer = 'offline';
    fireEvent.press(screen.getByRole('button', { name: 'Remove Back Squat from this workout' }));
    expect(await screen.findByText('Couldn’t remove Back Squat. Check your connection and try again.')).toBeTruthy();
  });

  it('adds a lift found by another spelling, and comes back saying which', async () => {
    const router = await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    await screen.findByTestId('pick-lift-screen');
    fireEvent.changeText(await screen.findByLabelText('Search lifts'), 'rdl');
    fireEvent.press(await screen.findByRole('button', { name: 'Romanian Deadlift' }));
    expect(await screen.findByText('Added Romanian Deadlift.')).toBeTruthy();
    expect(router.getPathname()).toBe('/macrocycle/1/workout/2/manage-lifts');
    expect(writes().map((w) => w.body)).toEqual([{ action: 'add', lift: 'Romanian Deadlift' }]);
    expect(writes()[0]?.key).toEqual(expect.any(String));
    expect(writes()[0]?.macrocycleId).toBe('mc-1');
    await waitFor(() => expect(listed()).toContain('Romanian Deadlift'));
  });

  it('swaps the row’s occurrence for the lift picked', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Replace Bench Press (2 of 2)' }));
    await screen.findByTestId('pick-lift-screen');
    fireEvent.press(await screen.findByRole('button', { name: 'Dips' }));
    expect(await screen.findByText('Swapped in Dips.')).toBeTruthy();
    expect(writes().map((w) => w.body)).toEqual([{ action: 'replace', lift: 'Bench Press', replacedBy: 'Dips', occurrence: 1 }]);
    await waitFor(() => expect(listed()).toEqual(['Back Squat', 'Bench Press', 'Dips', 'Yoke Walk']));
  });

  it('keeps a failed pick on the picker, and its retry sends the same idempotency key (#1662)', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    writeAnswer = 'offline';
    fireEvent.press(await screen.findByRole('button', { name: 'Dips' }));
    expect(await screen.findByText('Couldn’t save Dips. Check your connection and try again.')).toBeTruthy();
    writeAnswer = 'ok';
    fireEvent.press(screen.getByRole('button', { name: 'Dips' }));
    expect(await screen.findByText('Added Dips.')).toBeTruthy();
    const [first, retry] = writes();
    expect(first?.key).toEqual(expect.any(String));
    expect(retry?.key).toBe(first?.key);
  });

  it('sends the same key for a failed pick retried from the picker opened again (#1662)', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    writeAnswer = 'offline';
    fireEvent.press(await screen.findByRole('button', { name: 'Lat Pulldown' }));
    expect(await screen.findByText('Couldn’t save Lat Pulldown. Check your connection and try again.')).toBeTruthy();
    // Back to Manage Lifts, which drops the picker screen and anything it held.
    act(() => router.back());
    await screen.findByTestId('manage-lifts-screen');
    writeAnswer = 'ok';
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Lat Pulldown' }));
    expect(await screen.findByText('Added Lat Pulldown.')).toBeTruthy();
    const [first, retry] = writes();
    expect(first?.key).toEqual(expect.any(String));
    expect(retry?.key).toBe(first?.key);
  });

  it('says a pick once: a later Remove doesn’t bring it back', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Dips' }));
    expect(await screen.findByText('Added Dips.')).toBeTruthy();
    writeAnswer = 'offline';
    fireEvent.press(screen.getByRole('button', { name: 'Remove Back Squat from this workout' }));
    expect(await screen.findByText('Couldn’t remove Back Squat. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByText('Added Dips.')).toBeNull();
  });

  it('says a second pick of the same lift too', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Dips' }));
    expect(await screen.findByText('Added Dips.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Back Squat from this workout' }));
    expect(await screen.findByText('Removed Back Squat.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Dips' }));
    expect(await screen.findByText('Added Dips.')).toBeTruthy();
  });

  it('opens the picker with the program it read, without reading it again', async () => {
    await openManageLifts();
    const settingsReads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/users/me/settings')).length;
    const before = settingsReads();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    expect(await screen.findByRole('button', { name: 'Dips' })).toBeTruthy();
    expect(settingsReads()).toBe(before);
  });

  it('names a custom lift by its stored id when the custom lifts can’t be read', async () => {
    customFails = true;
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2/manage-lifts' });
    expect(await screen.findByText('c-1')).toBeTruthy();
    expect(screen.queryByText('Yoke Walk')).toBeNull();
  });

  it('still lists a complex when the complexes can’t be read', async () => {
    // The stub has no complexes route, so the read fails; the row is still listed and can be removed, as on the web.
    lifts = [...lifts, { lift: 'complex:cx1', sets: [], planned: false }];
    await openManageLifts();
    expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).endsWith('/lifts/complexes'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Remove Unknown complex from this workout' })).toBeTruthy();
  });

  it('lists every lift as it comes when the equipment can’t be read', async () => {
    equipmentFails = true;
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    await screen.findByRole('button', { name: 'Dips' });
    const picker = within(screen.getByTestId('pick-lift-screen'));
    expect(picker.queryByText(/^Needs /)).toBeNull();
    expect(picker.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(expect.arrayContaining(CATALOG));
  });

  it('says a pick wasn’t saved when the workout’s macrocycle changed', async () => {
    await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Add Lift' }));
    writeAnswer = 'moved';
    fireEvent.press(await screen.findByRole('button', { name: 'Dips' }));
    expect(await screen.findByText(/This workout changed since it was opened, so nothing was saved/)).toBeTruthy();
  });

  it('offers a Retry when the workout can’t be read', async () => {
    readFails = true;
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2/manage-lifts' });
    expect(await screen.findByText('Couldn’t load this workout’s lifts. Check your connection and try again.')).toBeTruthy();
    readFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Yoke Walk')).toBeTruthy();
  });

  it('opens a lift’s settings in the app’s lift editor, not the web (#3523)', async () => {
    const router = await openManageLifts();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Back Squat' }));
    await waitFor(() => expect(router.getPathname()).toBe('/macrocycle/1/workout/2/manage-lifts/edit/Back Squat'));
    expect(Linking.openURL).not.toHaveBeenCalled();
  });
});

// spec: requirement-104
describe('the LiftPicker component (#3168)', () => {
  function show(owned?: Parameters<typeof LiftPicker>[0]['owned'], onPick = jest.fn(() => Promise.resolve())) {
    render(
      <ThemeProvider>
        <LiftPicker catalog={CATALOG} owned={owned} onPick={onPick} failureMessage={(lift) => `No ${lift}.`} />
      </ThemeProvider>,
    );
    return onPick;
  }
  const names = () => screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);

  it('lists the lifts the equipment allows first, and says what the rest need (#2289)', () => {
    show(['barbell', 'rack', 'flat-bench', 'dip-bars']);
    const order = names();
    expect(order.indexOf('Romanian Deadlift')).toBeLessThan(order.findIndex((n) => n.startsWith('Lat Pulldown, needs ')));
    expect(screen.getByText(/^Needs .+\.$/)).toBeTruthy();
  });

  it('says when nothing matches', () => {
    show();
    fireEvent.changeText(screen.getByLabelText('Search lifts'), 'zzz');
    expect(screen.getByText('No lifts match “zzz”.')).toBeTruthy();
  });

  it('offers no other pick while one is saving, and shows a failure to pick again', async () => {
    let fail: (err: unknown) => void = () => {};
    const onPick = show(undefined, jest.fn(() => new Promise<void>((_, reject) => (fail = reject))));
    fireEvent.press(screen.getByRole('button', { name: 'Dips' }));
    expect(screen.getByRole('button', { name: 'Bench Press' }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByLabelText('Saving Dips')).toBeTruthy();
    await act(async () => fail(new Error('x')));
    expect(screen.getByText('No Dips.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bench Press' }).props.accessibilityState).toMatchObject({ disabled: false });
    expect(onPick).toHaveBeenCalledWith('Dips');
  });

  it('offers no other pick once one is saved, while the caller leaves', async () => {
    show();
    fireEvent.press(screen.getByRole('button', { name: 'Dips' }));
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: 'Bench Press' }).props.accessibilityState).toMatchObject({ disabled: true });
  });
});
