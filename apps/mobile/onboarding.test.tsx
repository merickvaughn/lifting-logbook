import type { TrainingMaxResponse } from '@lifting-logbook/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Linking } from 'react-native';

import OnboardingScreen from './app/(authed)/onboarding';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** A current macrocycle, or null for none (the API's 404). */
let dashboard: { macrocycleNum: number } | null;
let maxes: TrainingMaxResponse[];
let readsFail: boolean;
let catalogFails: boolean;
let switchFails: boolean;

/** The requests sent, as `METHOD path`, with their bodies. */
const sent = () =>
  jest.mocked(global.fetch).mock.calls.map(([url, init]) => ({
    // The path after the API's base, which may carry a prefix of its own.
    call: `${init?.method ?? 'GET'} ${new URL(String(url)).pathname.replace(/^.*?(?=\/programs\/)/, '')}`,
    body: init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
  }));

beforeEach(() => {
  resetClerk();
  dashboard = null;
  maxes = [];
  readsFail = false;
  catalogFails = false;
  switchFails = false;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: null, unit: 'lbs' });
    if (url.endsWith('/macrocycles/current')) {
      if (readsFail) return json({ code: 'internal-error', message: 'x' }, 500);
      return dashboard ? json(dashboard) : json({ code: 'not-found', message: 'none' }, 404);
    }
    if (url.endsWith('/training-maxes') && method === 'PATCH') return json([]);
    if (url.endsWith('/training-maxes')) return readsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json(maxes);
    if (url.endsWith('/lifts')) return catalogFails ? json({ code: 'internal-error', message: 'x' }, 500) : json(['Squat', 'Bench Press', 'Front Squat']);
    if (url.endsWith('/equipment')) return json({ equipment: null });
    if (method === 'POST' && url.endsWith('/switch')) {
      return switchFails ? json({ code: 'internal-error', message: 'x' }, 500) : json({ activeProgram: 'x', macrocycleNum: 1 }, 201);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(router, 'replace').mockImplementation(() => undefined);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

function show() {
  render(
    <ThemeProvider>
      <OnboardingScreen />
    </ThemeProvider>,
  );
}

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

/** Fills every weight field with `weight` and every reps field with `reps`. */
function fillLifts(weight: string, reps?: string) {
  for (const field of screen.getAllByLabelText(/ weight \(/)) fireEvent.changeText(field, weight);
  if (reps) for (const field of screen.getAllByLabelText(/ reps$/)) fireEvent.changeText(field, reps);
}

// spec: use-case-25
describe('Get Started on the phone (#3280)', () => {
  it('finds the maxes, picks a program, and starts it with the confirmed maxes', async () => {
    show();
    expect(await screen.findByText('Step 1 of 4: Choose Method')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Estimate from a recent lift/ }).props.accessibilityState).toEqual({ checked: true });
    press('Next');

    expect(screen.getByText('Step 2 of 4: Choose Program')).toBeTruthy();
    // The first tier with a program to pick, as on the web (#1859).
    expect(screen.getByRole('radio', { name: 'Beginner' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.press(screen.getByRole('radio', { name: 'Intermediate' }));
    fireEvent.press(screen.getByRole('radio', { name: /5\/3\/1 Boring But Big/ }));
    press('Next');

    expect(screen.getByText('Step 3 of 4: Enter Lifts')).toBeTruthy();
    expect(screen.getByText('Enter a recent heavy set (weight × reps) for each lift.')).toBeTruthy();
    // The program's lifts are seeded.
    expect(screen.getByLabelText('Squat weight (lb)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fillLifts('200');
    // A set needs reps too.
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fillLifts('225', '5');
    press('Next');

    expect(screen.getByText('Step 4 of 4: Confirm Maxes')).toBeTruthy();
    expect(screen.getByText(/Each training max \(TM\) is 90% of the 1RM/)).toBeTruthy();
    expect(screen.getAllByText('252.5 lb (TM 225 lb)').length).toBe(6);
    press('Start My Program');

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    const calls = sent();
    const switchAt = calls.findIndex((c) => c.call === 'POST /programs/531-bbb/switch');
    const saveAt = calls.findIndex((c) => c.call === 'PATCH /programs/531-bbb/training-maxes');
    expect(switchAt).toBeGreaterThanOrEqual(0);
    expect(saveAt).toBeGreaterThan(switchAt);
    expect(calls[saveAt]?.body).toEqual({
      maxes: ['Overhead Press', 'Lat Pulldown', 'Deadlift', 'Cable Crunch', 'Bench Press', 'Squat'].map((lift) => ({
        lift,
        weight: 225,
        unit: 'lbs',
      })),
    });
  });

  it('takes a training max as entered, with no reps', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Enter training maxes/ }));
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    expect(screen.queryAllByLabelText(/ reps$/)).toHaveLength(0);
    fillLifts('95');
    press('Next');
    expect(screen.getByText("Training maxes (TM) as entered — we'll use these as-is.")).toBeTruthy();
    expect(screen.getAllByText('TM 95 lb').length).toBe(5);
  });

  it('adds a lift from the catalog and removes one', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Enter manually/ }));
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    fireEvent.changeText(screen.getByLabelText('Search lifts'), 'front');
    fireEvent.press(await screen.findByRole('button', { name: 'Front Squat' }));
    expect(await screen.findByLabelText('Front Squat weight (lb)')).toBeTruthy();
    // The picker starts again, ready for another lift.
    expect(screen.getByLabelText('Search lifts').props.value).toBe('');
    press('Remove Front Squat');
    expect(screen.queryByLabelText('Front Squat weight (lb)')).toBeNull();
  });

  it('says so and stays when the program can’t be started', async () => {
    switchFails = true;
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    fillLifts('100', '5');
    press('Next');
    press('Start My Program');
    expect(await screen.findByText('Failed to start your program. Please try again.')).toBeTruthy();
    expect(screen.getByText('Step 4 of 4: Confirm Maxes')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
    expect(sent().some((c) => c.call.startsWith('PATCH'))).toBe(false);
  });

  it('opens the web’s Get Started to import a file', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Import from a file/ }));
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    fireEvent.press(screen.getByRole('link', { name: 'Import on the web' }));
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining(`to=${encodeURIComponent('/onboarding')}`)));
  });

  it('falls back to every catalog lift when the lifter’s can’t be read', async () => {
    catalogFails = true;
    show();
    expect(await screen.findByText('Step 1 of 4: Choose Method')).toBeTruthy();
  });
});

// spec: use-case-25
describe('who Get Started is for (#1550)', () => {
  it('sends a lifter with a macrocycle under way to Today', async () => {
    dashboard = { macrocycleNum: 2 };
    show();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(screen.queryByText(/Step 1 of 4/)).toBeNull();
  });

  it('sends a lifter with training maxes to Programs, to start the next macrocycle', async () => {
    maxes = [{ lift: 'Squat', weight: 225, unit: 'lbs', dateUpdated: '2026-12-01' }];
    show();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/programs'));
    expect(screen.queryByText(/Step 1 of 4/)).toBeNull();
  });

  it('shows Retry, never the flow, when the check fails', async () => {
    readsFail = true;
    show();
    expect(
      await screen.findByText('Couldn’t check whether you’ve started a program. Check your connection and try again.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Step 1 of 4/)).toBeNull();
    readsFail = false;
    press('Retry');
    expect(await screen.findByText('Step 1 of 4: Choose Method')).toBeTruthy();
  });
});
