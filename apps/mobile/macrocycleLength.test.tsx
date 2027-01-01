import type { ChangeMacrocycleLengthResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import LengthScreen from './app/(authed)/macrocycle/[macrocycleNum]/length';
import RootLayout from './app/_layout';

// spec: requirement-347
// The web dashboard's Change length card on the phone (#3449, from #2726).

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('@lifting-logbook/core', () => ({ ...jest.requireActual('@lifting-logbook/core'), localToday: () => '2026-06-17' }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
const row = (week: number): LiftingProgramSpecResponse => ({
  week,
  lift: 'Squat',
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5',
  wtDecrementPct: 0,
  activation: '',
});

/** A custom program of 2-week mesocycles, its macrocycle chosen to run 6 weeks. */
const SPEC = [row(1), row(2)];
let scheduled: boolean;
/** No macrocycle is in progress. */
let noMacrocycle: boolean;
/** The program's spec: its rows, or a failed read. */
let spec: LiftingProgramSpecResponse[] | 'fails';
/** What a dry run or save answers, by the length it was asked for; a failure when a code is given. */
let answer: (lengthWeeks: number, dryRun: boolean) => Partial<ChangeMacrocycleLengthResponse> | { code: string; status: number };
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The length requests sent, dry runs and saves, by their bodies. */
const lengthRequests = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([url]) => String(url).endsWith('/macrocycles/2/length'))
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

beforeEach(() => {
  jest.useFakeTimers();
  resetClerk();
  scheduled = true;
  noMacrocycle = false;
  spec = SPEC;
  answer = (lengthWeeks) => ({ lastDate: lengthWeeks > 6 ? '2026-08-10' : '2026-07-13' });
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
    if (url.endsWith('/users/me/settings')) {
      return json({ activeProgram: PROGRAM, unit: 'lbs', workoutSchedule: scheduled ? { type: 'fixed', days: [0, 2, 4] } : null });
    }
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/current`)) {
      if (noMacrocycle) return json({ statusCode: 404, message: 'Not Found' }, 404);
      return json({ program: PROGRAM, macrocycleNum: 2, lengthWeeks: 6, macrocycleStartDate: '2026-06-01', weeks: [] });
    }
    if (url.endsWith(`/programs/${PROGRAM}/spec`)) return spec === 'fails' ? json({ code: 'not-found', message: 'x' }, 404) : json(spec);
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/2/length`)) {
      const body = JSON.parse(String(init?.body)) as { lengthWeeks: number; dryRun?: boolean };
      const a = answer(body.lengthWeeks, body.dryRun === true);
      if ('code' in a) return json({ code: a.code, message: 'refused' }, a.status);
      return json({
        macrocycleNum: 2,
        lengthWeeks: body.lengthWeeks,
        workouts: body.lengthWeeks * 3,
        lastDate: null,
        loggedPastEnd: [],
        shortestHoldingWeeks: null,
        canMove: false,
        moved: [],
        dropped: 0,
        applied: body.dryRun !== true,
        ...a,
      });
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function open() {
  return renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': () => null,
      '(authed)/macrocycle/[macrocycleNum]/length': LengthScreen,
    },
    { initialUrl: '/macrocycle/2/length' },
  );
}

async function show() {
  const rendered = renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': () => null,
      '(authed)/macrocycle/[macrocycleNum]/length': LengthScreen,
    },
    { initialUrl: '/macrocycle/2/length' },
  );
  await screen.findByText('Change the length of Macrocycle 2');
  return rendered;
}

/** Types a length, then lets the check's delay pass. */
async function type(units: string) {
  fireEvent.changeText(screen.getByLabelText('Mesocycles (2 weeks each)'), units);
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
}

describe('Change length on the phone (#3449)', () => {
  it('starts from the length it runs now, in mesocycles', async () => {
    await show();
    expect(screen.getByText('It runs 3 mesocycles (6 weeks) now. Lengthen or shorten it; workouts you’ve logged stay logged. You’ll choose how your schedule follows.')).toBeTruthy();
    expect(screen.getByDisplayValue('3')).toBeTruthy();
    expect(screen.getByText('6 weeks (the length it runs now)')).toBeTruthy();
    expect(screen.getByText('Enter a different length to save.')).toBeTruthy();
  });

  it('checks a longer length, and saves it with the schedule chosen', async () => {
    const rendered = await show();
    await type('4');
    expect(await screen.findByText('8 weeks, last workout Aug 10, 2026')).toBeTruthy();
    expect(lengthRequests()).toEqual([{ lengthWeeks: 8, schedule: 'extend', today: '2026-06-17', dryRun: true }]);
    expect(screen.getByRole('radio', { name: 'Extend the end' })).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Redistribute' }));
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await waitFor(() => expect(lengthRequests()).toHaveLength(2));
    expect(lengthRequests()[1]).toEqual({ lengthWeeks: 8, schedule: 'redistribute', today: '2026-06-17', dryRun: true });
    await screen.findByText('8 weeks, last workout Aug 10, 2026');
    fireEvent.press(screen.getByRole('button', { name: 'Save length' }));
    expect(await screen.findByText('Saved: Macrocycle 2 now runs 4 mesocycles (8 weeks).')).toBeTruthy();
    expect(lengthRequests().at(-1)).toEqual({ lengthWeeks: 8, schedule: 'redistribute', today: '2026-06-17', expectedLoggedPastEnd: [] });
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/'));
  });

  it('asks Keep or Move for workouts logged past a shorter end, and sends the choice', async () => {
    answer = () => ({ lastDate: '2026-06-29', loggedPastEnd: [11, 12], canMove: true });
    await show();
    await type('2');
    expect(await screen.findByText('Workouts 11, 12 are logged past week 4')).toBeTruthy();
    expect(lengthRequests()).toEqual([{ lengthWeeks: 4, schedule: 'extend', today: '2026-06-17', dryRun: true }]);
    expect(screen.getByRole('radio', { name: 'Trim the end' })).toBeTruthy();
    expect(screen.getByText('Choose what happens to the logged workouts to save.')).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Move onto the last scheduled days' }));
    expect(screen.getByText('4 weeks, last workout Jun 29, 2026 as scheduled, before the logged workouts move')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save length' }));
    await screen.findByText('Saved: Macrocycle 2 now runs 2 mesocycles (4 weeks).');
    expect(lengthRequests().at(-1)).toEqual({
      lengthWeeks: 4,
      schedule: 'extend',
      today: '2026-06-17',
      loggedPastEnd: 'move',
      expectedLoggedPastEnd: [11, 12],
    });
  });

  it('offers Keep only when there is no room to move, and Shorten less', async () => {
    answer = (weeks) =>
      weeks === 2
        ? { lastDate: '2026-06-08', loggedPastEnd: [4], canMove: false, shortestHoldingWeeks: 4 }
        : { lastDate: '2026-06-29' };
    await show();
    await type('1');
    expect(await screen.findByText('Workout 4 is logged past week 2')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Move onto the last scheduled days' })).toBeDisabled();
    expect(screen.getByText('The shorter macrocycle has too few days you haven’t logged to move them onto.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Shorten less: 2 mesocycles (4 weeks), through week 4' }));
    expect(screen.getByDisplayValue('2')).toBeTruthy();
  });

  it('asks no schedule question when no schedule is saved', async () => {
    scheduled = false;
    await show();
    await type('4');
    await screen.findByText('8 weeks, last workout Aug 10, 2026');
    expect(screen.queryByRole('radio', { name: 'Extend the end' })).toBeNull();
  });

  it('refuses a length it can’t run, and checks nothing', async () => {
    await show();
    fireEvent.changeText(screen.getByLabelText('Mesocycles (2 weeks each)'), '27');
    expect(screen.getByText('Enter a whole number of mesocycles from 1 to 26: a macrocycle runs at most 52 weeks.')).toBeTruthy();
    expect(screen.getByText('Fix the length to save.')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(lengthRequests()).toHaveLength(0);
  });

  it('says a failed check, and checks again on Try again', async () => {
    let fail = true;
    answer = () => (fail ? { code: 'internal-error', status: 500 } : { lastDate: '2026-08-10' });
    await show();
    await type('4');
    expect(await screen.findByText('The change has to be checked before it can be saved.')).toBeTruthy();
    expect(screen.getByText('8 weeks')).toBeTruthy();
    fail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(await screen.findByText('8 weeks, last workout Aug 10, 2026')).toBeTruthy();
  });

  it('checks again when a save is refused because what is logged past the end changed', async () => {
    answer = (_weeks, dryRun) => (dryRun ? { lastDate: '2026-07-13' } : { code: 'logged-past-end', status: 409 });
    await show();
    await type('2');
    await screen.findByText('4 weeks, last workout Jul 13, 2026');
    fireEvent.press(screen.getByRole('button', { name: 'Save length' }));
    expect(await screen.findByText('refused')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    // The dry run, the refused save, and a second dry run.
    await waitFor(() => expect(lengthRequests().filter((b) => b.dryRun === true)).toHaveLength(2));
  });

  it('says a macrocycle that isn’t in progress can’t be changed, even when the program’s spec can’t be read', async () => {
    noMacrocycle = true;
    spec = 'fails';
    await open();
    expect(await screen.findByText('Macrocycle 2 isn’t the one in progress, so its length can’t be changed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save length' })).toBeNull();
  });

  it('offers no length to a program with no workouts to schedule', async () => {
    spec = [];
    await open();
    expect(await screen.findByText('Macrocycle 2’s program has no workouts to schedule, so its length can’t be changed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save length' })).toBeNull();
  });

  it('logs a failed check and a failed save', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    answer = (weeks, dryRun) => (dryRun && weeks === 4 ? { lastDate: '2026-07-13' } : { code: 'internal-error', status: 500 });
    await show();
    await type('4');
    await screen.findByText('The change has to be checked before it can be saved.');
    expect(warn).toHaveBeenCalledWith('[macrocycle] changeMacrocycleLength check failed', { macrocycleNum: 2, lengthWeeks: 8 }, expect.anything());
    await type('2');
    await screen.findByText('4 weeks, last workout Jul 13, 2026');
    fireEvent.press(screen.getByRole('button', { name: 'Save length' }));
    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith('[macrocycle] changeMacrocycleLength failed', { macrocycleNum: 2, lengthWeeks: 4 }, expect.anything()),
    );
  });
});
